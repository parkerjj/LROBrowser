use std::io::{self, Read, Seek, SeekFrom};

use base64::{Engine, engine::general_purpose::STANDARD};
use minisign::{PublicKey, PublicKeyBox, SignatureBox};
use serde::Deserialize;
use sha2::{Digest, Sha256};

#[cfg(target_os = "android")]
pub(crate) const ANDROID_FEED: &str = "https://client.ltsd.ro/native/android.json";
pub(crate) const MAX_MANIFEST_BYTES: usize = 64 * 1024;
const MAX_APK_BYTES: u64 = 256 * 1024 * 1024;

pub(crate) type UpdateError = Box<dyn std::error::Error + Send + Sync>;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AndroidRelease {
    pub version: String,
    pub version_code: u32,
    pub url: String,
    pub size: u64,
    pub min_os: u32,
    #[serde(default)]
    pub notes: String,
    sha256: String,
    signature: String,
}

pub(crate) fn parse_public_key(encoded: &str) -> Result<PublicKey, UpdateError> {
    let decoded = String::from_utf8(STANDARD.decode(encoded.trim())?)?;
    Ok(PublicKey::from_box(PublicKeyBox::from_string(&decoded)?)?)
}

pub(crate) fn read_manifest(
    bytes: &[u8],
    installed_version_code: u32,
    sdk: u32,
) -> Result<Option<AndroidRelease>, UpdateError> {
    if bytes.len() > MAX_MANIFEST_BYTES {
        return Err("Android update manifest exceeds its size limit".into());
    }
    let release: AndroidRelease = serde_json::from_slice(bytes)?;
    let mut version_parts = release.version.split('.');
    let canonical_version = version_parts
        .by_ref()
        .take(3)
        .filter(|part| {
            part.parse::<u64>()
                .is_ok_and(|number| part == &number.to_string())
        })
        .count()
        == 3
        && version_parts.next().is_none();
    let version = &release.version;
    let expected_url =
        format!("https://client.ltsd.ro/native/{version}/LRO-Client-{version}-android-arm64.apk");
    if !canonical_version
        || release.url != expected_url
        || !(100_000_001..=2_100_000_000).contains(&release.version_code)
        || release.min_os < 26
        || !(1..=MAX_APK_BYTES).contains(&release.size)
        || release.sha256.len() != 64
        || !release
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        || release.signature.is_empty()
    {
        return Err("Invalid Android release metadata".into());
    }
    Ok((release.version_code > installed_version_code && release.min_os <= sdk).then_some(release))
}

impl AndroidRelease {
    pub(crate) fn verify_apk(
        &self,
        key: &PublicKey,
        mut apk: impl Read + Seek,
    ) -> Result<(), UpdateError> {
        if apk.seek(SeekFrom::End(0))? != self.size {
            return Err("Android update package size differs from the manifest".into());
        }
        apk.rewind()?;
        let mut hash = Sha256::new();
        io::copy(&mut apk, &mut hash)?;
        if format!("{:x}", hash.finalize()) != self.sha256 {
            return Err("Android update package SHA-256 differs from the manifest".into());
        }
        let decoded = String::from_utf8(STANDARD.decode(&self.signature)?)?;
        let signature = SignatureBox::from_string(&decoded)?;
        let comment = signature.trusted_comment()?;
        let mut versions = comment
            .split('\t')
            .filter(|field| field.starts_with("version:"));
        let expected = format!("version:{}", self.version);
        if versions.next() != Some(expected.as_str()) || versions.next().is_some() {
            return Err("Android update signature announces a different version".into());
        }
        apk.rewind()?;
        minisign::verify(key, &signature, apk, true, false, false)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    use serde_json::{Value, json};

    const APK: &[u8] = b"test Android package bytes";
    const VERSION: &str = "1.1053.261130";
    const VERSION_CODE: u32 = 100_000_565;

    fn fixture(signed_version: &str) -> (PublicKey, Value) {
        let key = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let signature = minisign::sign(
            Some(&key.pk),
            &key.sk,
            APK,
            Some(&format!(
                "timestamp:1\tfile:update.apk\tversion:{signed_version}"
            )),
            None,
        )
        .unwrap();
        let key_encoded = STANDARD.encode(key.pk.to_box().unwrap().into_string());
        (
            parse_public_key(&key_encoded).unwrap(),
            json!({
                "version": VERSION, "versionCode": VERSION_CODE,
                "url": format!("https://client.ltsd.ro/native/{VERSION}/LRO-Client-{VERSION}-android-arm64.apk"),
                "sha256": format!("{:x}", Sha256::digest(APK)),
                "size": APK.len(), "minOs": 26, "notes": "Android update",
                "publishedAt": "2026-11-30T00:00:00Z",
                "signature": STANDARD.encode(signature.into_string()),
            }),
        )
    }

    fn offered(
        manifest: &Value,
        code: u32,
        sdk: u32,
    ) -> Result<Option<AndroidRelease>, UpdateError> {
        read_manifest(&serde_json::to_vec(manifest).unwrap(), code, sdk)
    }

    #[test]
    fn offers_only_a_newer_compatible_release() {
        let (_, mut manifest) = fixture(VERSION);
        let update = offered(&manifest, VERSION_CODE - 1, 26).unwrap().unwrap();
        assert_eq!(update.version, VERSION);
        assert_eq!(update.notes, "Android update");
        assert_eq!(update.version_code, VERSION_CODE);
        assert!(offered(&manifest, VERSION_CODE, 37).unwrap().is_none());
        assert!(offered(&manifest, VERSION_CODE + 1, 37).unwrap().is_none());
        manifest["minOs"] = json!(35);
        assert!(offered(&manifest, VERSION_CODE - 1, 34).unwrap().is_none());
        assert!(offered(&manifest, VERSION_CODE - 1, 35).unwrap().is_some());
    }

    #[test]
    fn rejects_invalid_update_metadata_and_other_download_destinations() {
        let (_, manifest) = fixture(VERSION);
        for (field, value) in [
            (
                "url",
                json!("https://client.ltsd.ro.example/native/file.apk"),
            ),
            (
                "url",
                json!(format!("{}?download=1", manifest["url"].as_str().unwrap())),
            ),
            (
                "url",
                json!(format!(
                    "https://client.ltsd.ro:443/native/{VERSION}/LRO-Client-{VERSION}-android-arm64.apk"
                )),
            ),
            ("version", json!("1.01053.261130")),
            ("versionCode", json!(100_000_000)),
            ("minOs", json!(25)),
            ("sha256", json!("not a SHA-256 digest")),
            ("size", json!(0)),
            ("size", json!(MAX_APK_BYTES + 1)),
        ] {
            let mut malformed = manifest.clone();
            malformed[field] = value;
            assert!(offered(&malformed, 0, 37).is_err(), "{field}: {malformed}");
        }
    }

    #[test]
    fn verifies_exact_apk_bytes_and_the_trusted_release_version() {
        let (key, manifest) = fixture(VERSION);
        let valid = offered(&manifest, 0, 26).unwrap().unwrap();
        valid.verify_apk(&key, Cursor::new(APK)).unwrap();
        assert!(valid.verify_apk(&key, Cursor::new(b"short")).is_err());
        assert!(
            valid
                .verify_apk(&key, Cursor::new(vec![0x61; APK.len()]))
                .is_err()
        );
        let (other_key, _) = fixture(VERSION);
        assert!(valid.verify_apk(&other_key, Cursor::new(APK)).is_err());
        let (wrong_version_key, wrong_version) = fixture("1.1052.261130");
        let update = offered(&wrong_version, 0, 26).unwrap().unwrap();
        assert!(
            update
                .verify_apk(&wrong_version_key, Cursor::new(APK))
                .is_err()
        );
        let mut changed_feed = manifest;
        let data = b"different package content";
        changed_feed["size"] = json!(data.len());
        changed_feed["sha256"] = json!(format!("{:x}", Sha256::digest(data)));
        let update = offered(&changed_feed, 0, 26).unwrap().unwrap();
        assert!(update.verify_apk(&key, Cursor::new(data)).is_err());
    }
}
