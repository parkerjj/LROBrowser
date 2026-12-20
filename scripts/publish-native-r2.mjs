import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { TextDecoder, parseArgs } from 'node:util';
import { fileURLToPath, URL } from 'node:url';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { createR2Client } from './publish-r2.mjs';

const cdn = 'https://client.ltsd.ro/';
const desktopKey = 'native/latest.json';
const linuxKey = 'native/linux.json';
const androidKey = 'native/android.json';
const androidVersionOffset = 100_000_000;
const androidMaxVersionCode = 2_100_000_000;
const androidMaxApkBytes = 256 * 1024 * 1024;
const androidMaxManifestBytes = 64 * 1024;
const textType = 'text/plain; charset=utf-8';
const jsonType = 'application/json; charset=utf-8';
const assetCache = 'public, max-age=31536000, immutable';
const feedCache = 'no-store, max-age=0';
const utf8 = new TextDecoder('utf-8', { fatal: true });

const packages = [
  { suffix: 'windows-x64-setup.exe', type: 'application/octet-stream', platforms: ['windows-x86_64'], installer: 'windows-x86_64' },
  { suffix: 'macos-universal.dmg', type: 'application/x-apple-diskimage', platforms: [], installer: 'darwin-universal' },
  { suffix: 'macos-universal.app.tar.gz', type: 'application/gzip', platforms: ['darwin-aarch64', 'darwin-x86_64'] },
  { suffix: 'linux-amd64.deb', type: 'application/vnd.debian.binary-package', platforms: ['linux-x86_64-deb'] },
  { suffix: 'linux-arm64.deb', type: 'application/vnd.debian.binary-package', platforms: ['linux-aarch64-deb'] },
  { suffix: 'linux-x86_64.rpm', type: 'application/x-rpm', platforms: ['linux-x86_64-rpm'] },
  { suffix: 'linux-aarch64.rpm', type: 'application/x-rpm', platforms: ['linux-aarch64-rpm'] },
];

function versionParts(version) {
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version)) {
    throw new Error('Invalid Native release version');
  }
  const parts = version.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger)) throw new Error('Native release version exceeds the safe integer range');
  return parts;
}

function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function base64(value, label, length) {
  const decoded = Buffer.from(value ?? '', 'base64');
  if (!decoded.length || decoded.toString('base64') !== value || (length !== undefined && decoded.length !== length)) {
    throw new Error(`Invalid ${label}`);
  }
  return decoded;
}

function loadPublicKey(contents) {
  const label = 'Native updater public key';
  const [comment, encoded, ...extra] = utf8.decode(base64(contents?.trim(), label)).trimEnd().split(/\r?\n/);
  if (!comment.startsWith('untrusted comment: ') || extra.length) throw new Error(`Invalid ${label}`);
  const bytes = base64(encoded, label, 42);
  if (!['Ed', 'ED'].includes(bytes.toString('ascii', 0, 2))) throw new Error(`Invalid ${label} algorithm`);
  // RFC 8410 SubjectPublicKeyInfo prefix for a 32-byte Ed25519 public key.
  const prefix = Buffer.from('302a300506032b6570032100', 'hex');
  const key = createPublicKey({ key: Buffer.concat([prefix, bytes.subarray(10)]), type: 'spki', format: 'der' });
  return { key, keyId: bytes.subarray(2, 10) };
}

function checkTauriSignature({ signature, bytes, publicKey, version, filename }) {
  // Tauri encodes a prehashed Minisign signature box as base64. Verify both
  // the payload and trusted comment with Node's Ed25519 implementation.
  const label = `Native updater signature for ${filename}`;
  const [comment, encoded, trustedLine, sealed, ...extra] = utf8.decode(base64(signature, label)).trimEnd().split(/\r?\n/);
  const trustedPrefix = 'trusted comment: ';
  if (!comment.startsWith('untrusted comment: ') || !trustedLine?.startsWith(trustedPrefix) || extra.length) {
    throw new Error(`Invalid ${label} format`);
  }
  const record = base64(encoded, label, 74);
  if (record.toString('ascii', 0, 2) !== 'ED' || !record.subarray(2, 10).equals(publicKey.keyId)) {
    throw new Error(`Invalid ${label} algorithm or key ID`);
  }
  const trusted = trustedLine.slice(trustedPrefix.length);
  const signedVersions = trusted.split('\t').filter(field => field.startsWith('version:'));
  if (signedVersions.length !== 1 || signedVersions[0] !== `version:${version}`) {
    throw new Error(`Wrong signed version in ${label}`);
  }
  const sig = record.subarray(10);
  const digest = createHash('blake2b512').update(bytes).digest();
  const global = base64(sealed, label, 64);
  if (!verify(null, digest, publicKey.key, sig)
    || !verify(null, Buffer.concat([sig, Buffer.from(trusted)]), publicKey.key, global)) {
    throw new Error(`Invalid ${label}`);
  }
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

function checkAndroidVersionCode(versionCode) {
  if (!Number.isInteger(versionCode) || versionCode <= androidVersionOffset || versionCode > androidMaxVersionCode) {
    throw new Error('Invalid Android versionCode');
  }
}

export function getAndroidVersionCode(version) {
  // The verified IWA version includes the commit counts of both repositories.
  const [, combinedCommitCount] = versionParts(version);
  const versionCode = androidVersionOffset + combinedCommitCount;
  checkAndroidVersionCode(versionCode);
  return versionCode;
}

async function readPackage(file, maxSize = Infinity) {
  const stat = await lstat(file);
  if (!stat.isFile() || !stat.size) throw new Error(`Missing or empty Native release file: ${path.basename(file)}`);
  const sizeError = () => new Error(`Invalid Native release file size: ${path.basename(file)}`);
  if (stat.size > maxSize) throw sizeError();
  const bytes = await readFile(file);
  if (!bytes.length || bytes.length > maxSize) throw sizeError();
  return bytes;
}

async function prepareRelease({ directory, version, commit, notes, publishedAt, publicKey }) {
  versionParts(version);
  if (typeof commit !== 'string' || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid Native release commit');
  const date = new Date(publishedAt);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid Native release timestamp');
  const common = { version, notes: notes ?? `LRO进阶客户端 ${version}`, pub_date: date.toISOString() };
  const desktop = { ...common, platforms: {}, installers: {} };
  const linux = { ...common, platforms: {} };
  const key = loadPublicKey(publicKey);
  const assets = [];
  const generated = {};
  const prefix = `native/${version}/`;

  for (const item of packages) {
    const filename = `LRO-Client-${version}-${item.suffix}`;
    const file = path.join(directory, filename);
    const bytes = await readPackage(file);
    const hash = sha256(bytes);
    const objectKey = `${prefix}${filename}`;
    assets.push({ objectKey, file, hash, size: bytes.length, type: item.type });
    const checksum = Buffer.from(`${hash}  ${filename}\n`);
    generated[`${filename}.sha256`] = checksum;
    assets.push({ objectKey: `${objectKey}.sha256`, bytes: checksum, type: textType });

    const download = { url: new URL(objectKey, cdn).href, sha256: hash, size: bytes.length };
    if (item.installer) desktop.installers[item.installer] = download;
    if (item.platforms.length) {
      const signature = (await readPackage(`${file}.sig`)).toString('utf8').trim();
      checkTauriSignature({ signature, bytes, publicKey: key, version, filename });
      assets.push({ objectKey: `${objectKey}.sig`, bytes: Buffer.from(signature), type: textType });
      const platform = { ...download, signature };
      const feed = item.suffix.startsWith('linux-') ? linux : desktop;
      for (const platformKey of item.platforms) feed.platforms[platformKey] = platform;
    }
  }

  for (const [filename, data] of [['latest.json', desktop], ['linux.json', linux]]) {
    const bytes = jsonBytes(data);
    generated[filename] = bytes;
    assets.push({ objectKey: `${prefix}${filename}`, bytes, type: jsonType });
  }
  assets.push({ objectKey: `${prefix}release.json`, bytes: jsonBytes({ version, commit, pub_date: common.pub_date }), type: jsonType });
  return { assets, generated, desktop, linux };
}

const missingObject = error => ['NoSuchKey', 'NotFound'].includes(error?.name) || error?.$metadata?.httpStatusCode === 404;
const rejectedWrite = error => ['PreconditionFailed', 'ConditionalRequestConflict'].includes(error?.name)
  || [409, 412].includes(error?.$metadata?.httpStatusCode);

async function putImmutable(client, bucket, asset) {
  const bytes = asset.bytes ?? await readPackage(asset.file);
  const hash = sha256(bytes);
  if (asset.hash && asset.hash !== hash) throw new Error(`Native release file changed after verification: ${asset.objectKey}`);
  const input = { Bucket: bucket, Key: asset.objectKey };
  try {
    await client.send(new PutObjectCommand({ ...input, Body: bytes, ContentType: asset.type,
      CacheControl: assetCache, Metadata: { sha256: hash }, IfNoneMatch: '*' }));
  } catch (error) {
    if (!rejectedWrite(error)) throw error;
    const object = await client.send(new HeadObjectCommand(input));
    if (object.Metadata?.sha256 !== hash || object.ContentLength !== bytes.length) {
      throw new Error(`Immutable Native release conflict: ${asset.objectKey}`);
    }
  }
}

async function readFeed(client, bucket, key) {
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!object.ETag || !object.Body) throw new Error(`Missing ETag or body for ${key}`);
    const body = await object.Body.transformToString();
    return { etag: object.ETag, manifest: JSON.parse(body), body };
  } catch (error) {
    if (missingObject(error)) return null;
    throw error;
  }
}

function feedCanAdvance(previous, manifest, body, key) {
  if (!previous) return true;
  const order = compareVersions(manifest.version, previous.manifest.version);
  if (order === 0) {
    if (previous.body !== body.toString('utf8')) throw new Error(`Native release version conflict for ${key}`);
    return false;
  }
  if (key === androidKey) {
    const previousCode = previous.manifest.versionCode;
    checkAndroidVersionCode(previousCode);
    if (manifest.versionCode <= previousCode) {
      throw new Error(`Refusing Android versionCode ${manifest.versionCode} at or below ${previousCode}`);
    }
  } else if (order < 0) {
    throw new Error(`Refusing older Native release for ${key}`);
  }
  return true;
}

async function publishFeed(client, bucket, key, manifest, bytes) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const previous = await readFeed(client, bucket, key);
    if (!feedCanAdvance(previous, manifest, bytes, key)) return;
    const condition = previous ? { IfMatch: previous.etag } : { IfNoneMatch: '*' };
    try {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: jsonType,
        CacheControl: feedCache, ...condition }));
      return;
    } catch (error) {
      if (!rejectedWrite(error)) throw error;
    }
  }
  throw new Error(`Concurrent Native releases prevented publishing ${key}`);
}

export async function publishNativeRelease({ client, bucket, verifyArtifact, ...release }) {
  if (typeof bucket !== 'string' || !bucket.trim()) throw new Error('Missing Native release R2 bucket');
  const { assets, generated, desktop, linux } = await prepareRelease(release);
  const feeds = [[desktopKey, desktop, generated['latest.json']], [linuxKey, linux, generated['linux.json']]];
  for (const [key, manifest, bytes] of feeds) {
    feedCanAdvance(await readFeed(client, bucket, key), manifest, bytes, key);
  }
  for (const [name, bytes] of Object.entries(generated)) await writeFile(path.join(release.directory, name), bytes);
  for (const asset of assets) await putImmutable(client, bucket, asset);
  if (verifyArtifact) {
    await Promise.all(assets.filter(asset => asset.file).map(asset =>
      verifyArtifact({ url: new URL(asset.objectKey, cdn).href, size: asset.size })));
  }
  for (const [key, manifest, bytes] of feeds) {
    await publishFeed(client, bucket, key, manifest, bytes);
  }
  return { version: release.version, files: assets.length, feeds: [desktopKey, linuxKey] };
}

export async function publishAndroidRelease({ client, bucket, file, version, versionCode, publicKey, publishedAt,
  notes = `LRO进阶客户端 ${version}`, verifyArtifact = verifyPublicArtifact }) {
  if (typeof bucket !== 'string' || !bucket.trim()) throw new Error('Missing Native release R2 bucket');
  versionParts(version);
  checkAndroidVersionCode(versionCode);
  if (typeof publishedAt !== 'string' || Number.isNaN(Date.parse(publishedAt)) || new Date(publishedAt).toISOString() !== publishedAt) {
    throw new Error('Invalid Android release timestamp');
  }
  if (typeof notes !== 'string') throw new Error('Invalid Android release notes');
  const filename = `LRO-Client-${version}-android-arm64.apk`;
  const objectKey = `native/${version}/${filename}`;
  const bytes = await readPackage(file, androidMaxApkBytes);
  const signature = (await readPackage(`${file}.sig`, androidMaxManifestBytes)).toString('utf8').trim();
  checkTauriSignature({ signature, bytes, publicKey: loadPublicKey(publicKey), version, filename });
  const hash = sha256(bytes);
  const checksum = Buffer.from(`${hash}  ${filename}\n`);
  const url = new URL(objectKey, cdn).href;
  const manifest = { version, versionCode, url, sha256: hash, size: bytes.length, minOs: 26, notes, publishedAt, signature };
  const manifestBytes = jsonBytes(manifest);
  if (manifestBytes.length > androidMaxManifestBytes) throw new Error('Invalid Android update manifest size');

  feedCanAdvance(await readFeed(client, bucket, androidKey), manifest, manifestBytes, androidKey);
  await writeFile(path.join(path.dirname(file), 'android.json'), manifestBytes);
  await putImmutable(client, bucket, { objectKey, bytes, hash, type: 'application/vnd.android.package-archive' });
  await putImmutable(client, bucket, { objectKey: `${objectKey}.sha256`, bytes: checksum, type: textType });
  await Promise.all([
    verifyArtifact({ url, size: bytes.length, sha256: hash }),
    verifyArtifact({ url: `${url}.sha256`, size: checksum.length, sha256: sha256(checksum) }),
  ]);
  await publishFeed(client, bucket, androidKey, manifest, manifestBytes);
  return { version, url, sha256: hash };
}

async function hashPublicArtifact(body, size) {
  const hash = createHash('sha256');
  let received = 0;
  for await (const chunk of body) {
    received += chunk.byteLength;
    if (received > size) throw new Error(`Content exceeds expected size ${size}`);
    hash.update(chunk);
  }
  if (received !== size) throw new Error(`Received ${received} bytes, expected ${size}`);
  return hash.digest('hex');
}

async function verifyPublicArtifact({ url, size, sha256: expectedHash }) {
  let lastError;
  for (const wait of [0, 1500, 3000, 6000, 12000]) {
    if (wait) await delay(wait);
    let actualHash;
    try {
      const response = await globalThis.fetch(url, {
        method: expectedHash ? 'GET' : 'HEAD', redirect: 'error',
        signal: globalThis.AbortSignal.timeout(expectedHash ? 120_000 : 7500),
        headers: { 'accept-encoding': 'identity' },
      });
      const length = response.headers.get('content-length');
      if (response.status !== 200 || (length !== String(size) && (!expectedHash || length !== null))) {
        lastError = `HTTP ${response.status}, Content-Length ${length ?? 'missing'}, expected ${size}`;
        await response.body?.cancel();
        continue;
      }
      if (!expectedHash) return;
      actualHash = await hashPublicArtifact(response.body, size);
    } catch (error) {
      lastError = error.message;
      continue;
    }
    if (actualHash === expectedHash) return;
    throw new Error(`Public Native release artifact SHA-256 differs from the signed release: ${url}`);
  }
  throw new Error(`Native release artifact is not publicly downloadable: ${url} (${lastError})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    'release-dir': { type: 'string' }, 'android-apk': { type: 'string' },
    version: { type: 'string' }, commit: { type: 'string' },
    'notes-file': { type: 'string' }, 'published-at': { type: 'string' }, 'version-code': { type: 'string' },
  } });
  const androidApk = values['android-apk'];
  const validCommit = /^[a-f0-9]{40}$/.test(values.commit ?? '');
  if (androidApk && (values['release-dir'] !== undefined || values['published-at'] !== undefined || !values.version
    || !values['version-code'] || !validCommit)) {
    throw new Error('--android-apk requires --version, --version-code and --commit and excludes --release-dir and --published-at');
  }
  if (!androidApk && (!values['release-dir'] || !values.version || !validCommit)) {
    throw new Error('--release-dir, --version and --commit are required');
  }
  const required = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'NATIVE_UPDATER_PUBLIC_KEY'];
  for (const name of required) {
    if (!process.env[name]?.trim()) throw new Error(`${name} is required`);
  }
  const client = createR2Client({ accountId: process.env.R2_ACCOUNT_ID, endpoint: process.env.R2_ENDPOINT,
    accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY });
  const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const publishedAt = values['published-at'] ?? git(['show', '--no-patch', '--format=%cI', values.commit]);
  const notes = values['notes-file'] ? await readFile(values['notes-file'], 'utf8') : undefined;
  const options = { client, bucket: process.env.R2_BUCKET, version: values.version, verifyArtifact: verifyPublicArtifact,
    notes, publicKey: process.env.NATIVE_UPDATER_PUBLIC_KEY };
  let result;
  if (androidApk) {
    const versionCode = getAndroidVersionCode(values.version);
    if (String(versionCode) !== values['version-code']) {
      throw new Error('The verified APK versionCode differs from the code derived from the IWA version');
    }
    result = await publishAndroidRelease({ ...options, file: androidApk, versionCode, publishedAt: new Date(publishedAt).toISOString() });
  } else {
    result = await publishNativeRelease({ ...options, directory: values['release-dir'], commit: values.commit, publishedAt });
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
