(function (a, b, c) {
  var d = { function: !0, object: !0 },
    e = d[typeof exports] && exports && !exports.nodeType && exports,
    d = d[typeof module] && module && !module.nodeType && module,
    m = e && d && "object" === typeof global && global,
    h = d && d.exports === e && e;
  !m || (m.global !== m && m.window !== m && m.self !== m) || (a = m);
  "function" === typeof define && "object" === typeof define.amd && define.amd
    ? (define("Vendors/luaparse", ["exports"], c), e && h && c(d.exports))
    : e && d
      ? h
        ? c(d.exports)
        : c(e)
      : c((a[b] = {}));
})(this, "luaparse", function (a) {
  function b(a) {
    if (wa) {
      var d = xa.pop();
      d.complete();
      d.bless(a);
    }
    if (X.onCreateNode) X.onCreateNode(a);
    return a;
  }
  function c(a) {
    var d = Y.call(arguments, 1);
    return (a = a.replace(/%(\d)/g, function (a, b) {
      return "" + d[b - 1] || "";
    }));
  }
  function d() {
    for (
      var a = Y.call(arguments), d = {}, b, c, e = 0, f = a.length;
      e < f;
      ++e
    )
      for (c in ((b = a[e]), b)) b.hasOwnProperty(c) && (d[c] = b[c]);
    return d;
  }
  function e(a) {
    return Object.create
      ? Object.create(a, {
          line: { writable: !0, value: a.line },
          index: { writable: !0, value: a.index },
          column: { writable: !0, value: a.column },
        })
      : a;
  }
  function m(a) {
    var d = c.apply(null, Y.call(arguments, 1)),
      b;
    "undefined" !== typeof a.line
      ? ((b = a.range[0] - a.lineStart),
        (d = e(new SyntaxError(c("[%1:%2] %3", a.line, b, d)))),
        (d.line = a.line),
        (d.index = a.range[0]))
      : ((b = V - ra + 1),
        (d = e(new SyntaxError(c("[%1:%2] %3", ka, b, d)))),
        (d.index = V),
        (d.line = ka));
    d.column = b;
    throw d;
  }
  function h(a, d) {
    m(d, ia.expectedToken, a, d.value);
  }
  function r(a) {
    var d = sa.value;
    if ("undefined" !== typeof a.type) {
      var b;
      switch (a.type) {
        case 2:
          b = "string";
          break;
        case 4:
          b = "keyword";
          break;
        case 8:
          b = "identifier";
          break;
        case 16:
          b = "number";
          break;
        case 32:
          b = "symbol";
          break;
        case 64:
          b = "boolean";
          break;
        case 128:
          return m(a, ia.unexpected, "symbol", "nil", d);
      }
      return m(a, ia.unexpected, b, a.value, d);
    }
    return m(a, ia.unexpected, "symbol", a, d);
  }
  function q() {
    for (g(); 45 === Z.charCodeAt(V) && 45 === Z.charCodeAt(V + 1);) {
      ja = V;
      V += 2;
      var a = Z.charAt(V),
        d = "",
        b = !1,
        c = V,
        e = ra,
        h = ka;
      "[" === a && ((d = u(!0)), !1 === d ? (d = a) : (b = !0));
      if (!b) {
        for (; V < ta && !B(Z.charCodeAt(V));) ++V;
        X.comments && (d = Z.slice(c, V));
      }
      if (X.comments) {
        a = S.comment(d, Z.slice(ja, V));
        X.locations &&
          (a.loc = {
            start: { line: h, column: ja - e },
            end: { line: ka, column: V - ra },
          });
        X.ranges && (a.range = [ja, V]);
        if (X.onCreateNode) X.onCreateNode(a);
        la.push(a);
      }
      g();
    }
    if (V >= ta)
      return {
        type: 1,
        value: "\x3ceof\x3e",
        line: ka,
        lineStart: ra,
        range: [V, V],
      };
    e = Z.charCodeAt(V);
    h = Z.charCodeAt(V + 1);
    ja = V;
    a =
      (65 <= e && 90 >= e) || (97 <= e && 122 >= e) || 95 === e
        ? !0
        : X.extendedIdentifiers && 128 <= e
          ? !0
          : !1;
    if (a) {
      for (; y(Z.charCodeAt(++V)););
      e = l(Z.slice(ja, V));
      z(e)
        ? (h = 4)
        : "true" === e || "false" === e
          ? ((h = 64), (e = "true" === e))
          : "nil" === e
            ? ((h = 128), (e = null))
            : (h = 8);
      return { type: h, value: e, line: ka, lineStart: ra, range: [ja, V] };
    }
    switch (e) {
      case 39:
      case 34:
        e = Z.charCodeAt(V++);
        h = ka;
        a = ra;
        d = V;
        for (b = ""; V < ta;) {
          c = Z.charCodeAt(V++);
          if (e === c) break;
          if (92 === c) ((b += l(Z.slice(d, V - 1)) + p()), (d = V));
          else if (V >= ta || B(c))
            ((b += Z.slice(d, V - 1)),
              m({}, ia.unfinishedString, b + String.fromCharCode(c)));
        }
        b += l(Z.slice(d, V - 1));
        return {
          type: 2,
          value: b,
          line: h,
          lineStart: a,
          lastLine: ka,
          lastLineStart: ra,
          range: [ja, V],
        };
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        return n();
      case 46:
        return O(h)
          ? n()
          : 46 === h
            ? 46 === Z.charCodeAt(V + 2)
              ? ((V += 3),
                {
                  type: 256,
                  value: "...",
                  line: ka,
                  lineStart: ra,
                  range: [ja, V],
                })
              : f("..")
            : f(".");
      case 61:
        return 61 === h ? f("\x3d\x3d") : f("\x3d");
      case 62:
        return qa.bitwiseOperators && 62 === h
          ? f("\x3e\x3e")
          : 61 === h
            ? f("\x3e\x3d")
            : f("\x3e");
      case 60:
        return qa.bitwiseOperators && 60 === h
          ? f("\x3c\x3c")
          : 61 === h
            ? f("\x3c\x3d")
            : f("\x3c");
      case 126:
        if (61 === h) return f("~\x3d");
        if (!qa.bitwiseOperators) break;
        return f("~");
      case 58:
        return qa.labels && 58 === h ? f("::") : f(":");
      case 91:
        return 91 === h || 61 === h
          ? ((e = ka),
            (h = ra),
            (a = u(!1)),
            !1 === a && m(aa, ia.expected, "[", aa.value),
            {
              type: 2,
              value: l(a),
              line: e,
              lineStart: h,
              lastLine: ka,
              lastLineStart: ra,
              range: [ja, V],
            })
          : f("[");
      case 47:
        return qa.integerDivision && 47 === h ? f("//") : f("/");
      case 38:
      case 124:
        if (!qa.bitwiseOperators) break;
      case 42:
      case 94:
      case 37:
      case 44:
      case 123:
      case 125:
      case 93:
      case 40:
      case 41:
      case 59:
      case 35:
      case 45:
      case 43:
        return f(Z.charAt(V));
    }
    return r(Z.charAt(V));
  }
  function k() {
    var a = Z.charCodeAt(V),
      d = Z.charCodeAt(V + 1);
    return B(a)
      ? (10 === a && 13 === d && ++V,
        13 === a && 10 === d && ++V,
        ++ka,
        (ra = ++V),
        !0)
      : !1;
  }
  function g() {
    for (; V < ta;) {
      var a = Z.charCodeAt(V);
      if (9 === a || 32 === a || 11 === a || 12 === a) ++V;
      else if (!k()) break;
    }
  }
  function t(a) {
    return 128 > a
      ? String.fromCharCode(a)
      : 2048 > a
        ? String.fromCharCode(192 | (a >> 6), 128 | (a & 63))
        : 65536 > a
          ? String.fromCharCode(
              224 | (a >> 12),
              128 | ((a >> 6) & 63),
              128 | (a & 63),
            )
          : 1114112 > a
            ? String.fromCharCode(
                240 | (a >> 18),
                128 | ((a >> 12) & 63),
                128 | ((a >> 6) & 63),
                128 | (a & 63),
              )
            : null;
  }
  function l(a) {
    return a.replace(
      /[\ud800-\udbff][\udc00-\udfff]|[^\x00-\x7f]/g,
      function (a) {
        return 1 === a.length
          ? t(a.charCodeAt(0))
          : t(
              65536 +
                (((a.charCodeAt(0) & 1023) << 10) | (a.charCodeAt(1) & 1023)),
            );
      },
    );
  }
  function f(a) {
    V += a.length;
    return { type: 32, value: a, line: ka, lineStart: ra, range: [ja, V] };
  }
  function n() {
    var a = Z.charAt(V),
      d = Z.charAt(V + 1);
    if ("0" === a && 0 <= "xX".indexOf(d || null)) {
      var a = 0,
        b = 1,
        d = 1,
        c,
        e;
      c = V += 2;
      for (
        C(Z.charCodeAt(V)) || m({}, ia.malformedNumber, Z.slice(ja, V));
        C(Z.charCodeAt(V));
      )
        ++V;
      c = parseInt(Z.slice(c, V), 16);
      if ("." === Z.charAt(V)) {
        for (e = ++V; C(Z.charCodeAt(V));) ++V;
        a = Z.slice(e, V);
        a = e === V ? 0 : parseInt(a, 16) / Math.pow(16, V - e);
      }
      if (0 <= "pP".indexOf(Z.charAt(V) || null)) {
        ++V;
        0 <= "+-".indexOf(Z.charAt(V) || null) &&
          (d = "+" === Z.charAt(V++) ? 1 : -1);
        b = V;
        for (
          O(Z.charCodeAt(V)) || m({}, ia.malformedNumber, Z.slice(ja, V));
          O(Z.charCodeAt(V));
        )
          ++V;
        b = Z.slice(b, V);
        b = Math.pow(2, b * d);
      }
      a = (c + a) * b;
    } else {
      for (; O(Z.charCodeAt(V));) ++V;
      if ("." === Z.charAt(V)) for (++V; O(Z.charCodeAt(V));) ++V;
      if (0 <= "eE".indexOf(Z.charAt(V) || null))
        for (
          ++V,
            0 <= "+-".indexOf(Z.charAt(V) || null) && ++V,
            O(Z.charCodeAt(V)) || m({}, ia.malformedNumber, Z.slice(ja, V));
          O(Z.charCodeAt(V));
        )
          ++V;
      a = parseFloat(Z.slice(ja, V));
    }
    return { type: 16, value: a, line: ka, lineStart: ra, range: [ja, V] };
  }
  function p() {
    var a = V;
    switch (Z.charAt(V)) {
      case "a":
        return (++V, "\u0007");
      case "n":
        return (++V, "\n");
      case "r":
        return (++V, "\r");
      case "t":
        return (++V, "\t");
      case "v":
        return (++V, "\x0B");
      case "b":
        return (++V, "\b");
      case "f":
        return (++V, "\f");
      case "\r":
      case "\n":
        return (k(), "\n");
      case "0":
      case "1":
      case "2":
      case "3":
      case "4":
      case "5":
      case "6":
      case "7":
      case "8":
      case "9":
        for (; O(Z.charCodeAt(V)) && 3 > V - a;) ++V;
        a = parseInt(Z.slice(a, V), 10);
        255 < a && m({}, ia.decimalEscapeTooLarge, "\\" + a);
        return String.fromCharCode(a);
      case "z":
        if (qa.skipWhitespaceEscape) return (++V, g(), "");
      case "x":
        if (qa.hexEscapes) {
          if (C(Z.charCodeAt(V + 1)) && C(Z.charCodeAt(V + 2)))
            return (
              (V += 3),
              String.fromCharCode(parseInt(Z.slice(a + 1, V), 16))
            );
          m({}, ia.hexadecimalDigitExpected, "\\" + Z.slice(a, V + 2));
        }
      case "u":
        if (qa.unicodeEscapes) {
          a = V++;
          "{" !== Z.charAt(V++) &&
            m({}, ia.braceExpected, "{", "\\" + Z.slice(a, V));
          for (
            C(Z.charCodeAt(V)) ||
            m({}, ia.hexadecimalDigitExpected, "\\" + Z.slice(a, V));
            48 === Z.charCodeAt(V);
          )
            ++V;
          for (var d = V; C(Z.charCodeAt(V));)
            (++V,
              6 < V - d && m({}, ia.tooLargeCodepoint, "\\" + Z.slice(a, V)));
          var b = Z.charAt(V++);
          "}" !== b &&
            ('"' === b || "'" === b
              ? m({}, ia.braceExpected, "}", "\\" + Z.slice(a, V--))
              : m({}, ia.hexadecimalDigitExpected, "\\" + Z.slice(a, V)));
          d = parseInt(Z.slice(d, V - 1), 16);
          d = t(d);
          null === d && m({}, ia.tooLargeCodepoint, "\\" + Z.slice(a, V));
          return d;
        }
      default:
        qa.strictEscapes && m({}, ia.invalidEscape, "\\" + Z.slice(a, V + 1));
      case "\\":
      case '"':
      case "'":
        return Z.charAt(V++);
    }
  }
  function u(a) {
    var d = 0,
      b = "",
      c = !1,
      e,
      f,
      h = ka;
    for (++V; "\x3d" === Z.charAt(V + d);) ++d;
    if ("[" !== Z.charAt(V + d)) return !1;
    V += d + 1;
    B(Z.charCodeAt(V)) && k();
    for (f = V; V < ta;) {
      for (; B(Z.charCodeAt(V));) k();
      e = Z.charAt(V++);
      if ("]" === e) {
        c = !0;
        for (e = 0; e < d; ++e) "\x3d" !== Z.charAt(V + e) && (c = !1);
        "]" !== Z.charAt(V + d) && (c = !1);
      }
      if (c) return ((b += Z.slice(f, V - 1)), (V += d + 1), b);
    }
    m(
      {},
      a ? ia.unfinishedLongComment : ia.unfinishedLongString,
      h,
      "\x3ceof\x3e",
    );
  }
  function v() {
    va = aa;
    aa = sa;
    sa = q();
  }
  function A(a) {
    return a === aa.value ? (v(), !0) : !1;
  }
  function D(a) {
    a === aa.value ? v() : m(aa, ia.expected, a, aa.value);
  }
  function B(a) {
    return 10 === a || 13 === a;
  }
  function O(a) {
    return 48 <= a && 57 >= a;
  }
  function C(a) {
    return (
      (48 <= a && 57 >= a) || (97 <= a && 102 >= a) || (65 <= a && 70 >= a)
    );
  }
  function y(a) {
    return (65 <= a && 90 >= a) ||
      (97 <= a && 122 >= a) ||
      95 === a ||
      (48 <= a && 57 >= a) ||
      (X.extendedIdentifiers && 128 <= a)
      ? !0
      : !1;
  }
  function z(a) {
    switch (a.length) {
      case 2:
        return "do" === a || "if" === a || "in" === a || "or" === a;
      case 3:
        return "and" === a || "end" === a || "for" === a || "not" === a;
      case 4:
        if ("else" === a || "then" === a) return !0;
        if (qa.labels && !qa.contextualGoto) return "goto" === a;
        break;
      case 5:
        return "break" === a || "local" === a || "until" === a || "while" === a;
      case 6:
        return "elseif" === a || "repeat" === a || "return" === a;
      case 8:
        return "function" === a;
    }
    return !1;
  }
  function J(a) {
    if (1 === a.type) return !0;
    if (4 !== a.type) return !1;
    switch (a.value) {
      case "else":
      case "elseif":
      case "end":
      case "until":
        return !0;
      default:
        return !1;
    }
  }
  function I() {
    var a = Array.apply(null, ua[Aa++]);
    ua.push(a);
    if (X.onCreateScope) X.onCreateScope();
  }
  function L() {
    ua.pop();
    Aa--;
    if (X.onDestroyScope) X.onDestroyScope();
  }
  function x(a) {
    if (X.onLocalDeclaration) X.onLocalDeclaration(a);
    -1 === ba(ua[Aa], a) && ua[Aa].push(a);
  }
  function N(a) {
    x(a.name);
    E(a, !0);
  }
  function E(a, d) {
    var b;
    if ((b = !d)) {
      a: {
        b = 0;
        for (var c = Ba.length; b < c; ++b) if (Ba[b].name === a.name) break a;
        b = -1;
      }
      b = -1 === b;
    }
    b && Ba.push(a);
    a.isLocal = d;
  }
  function F() {
    return new G(aa);
  }
  function G(a) {
    X.locations &&
      (this.loc = {
        start: { line: a.line, column: a.range[0] - a.lineStart },
        end: { line: 0, column: 0 },
      });
    X.ranges && (this.range = [a.range[0], 0]);
  }
  function H() {
    wa && xa.push(F());
  }
  function K(a) {
    wa && xa.push(a);
  }
  function P() {
    v();
    H();
    X.scope && I();
    var a = M();
    X.scope && L();
    1 !== aa.type && r(aa);
    wa && !a.length && (va = aa);
    return b(S.chunk(a));
  }
  function M(a) {
    a = [];
    for (var d; !J(aa);) {
      if ("return" === aa.value) {
        a.push(R());
        break;
      }
      d = R();
      A(";");
      d && a.push(d);
    }
    return a;
  }
  function R() {
    H();
    if (4 === aa.type)
      switch (aa.value) {
        case "local":
          v();
          var a;
          var d;
          if (8 === aa.type) {
            a = [];
            var c = [];
            do ((d = W()), a.push(d));
            while (A(","));
            if (A("\x3d")) {
              do ((d = ca()), c.push(d));
              while (A(","));
            }
            if (X.scope) {
              d = 0;
              for (var e = a.length; d < e; ++d) N(a[d]);
            }
            a = b(S.localStatement(a, c));
          } else
            A("function")
              ? ((d = W()), X.scope && (N(d), I()), (a = da(d, !0)))
              : (h("\x3cname\x3e", aa), (a = void 0));
          return a;
        case "if":
          v();
          c = [];
          wa && ((a = xa[xa.length - 1]), xa.push(a));
          d = ca();
          D("then");
          X.scope && I();
          e = M();
          X.scope && L();
          c.push(b(S.ifClause(d, e)));
          for (wa && (a = F()); A("elseif");)
            (K(a),
              (d = ca()),
              D("then"),
              X.scope && I(),
              (e = M()),
              X.scope && L(),
              c.push(b(S.elseifClause(d, e))),
              wa && (a = F()));
          A("else") &&
            (wa && ((a = new G(va)), xa.push(a)),
            X.scope && I(),
            (e = M()),
            X.scope && L(),
            c.push(b(S.elseClause(e))));
          D("end");
          return b(S.ifStatement(c));
        case "return":
          v();
          a = [];
          if ("end" !== aa.value) {
            c = fa(0);
            for (null != c && a.push(c); A(",");) ((c = ca()), a.push(c));
            A(";");
          }
          return b(S.returnStatement(a));
        case "function":
          v();
          wa && (c = F());
          a = W();
          X.scope && (E(a, -1 !== ba(ua[Aa], a.name)), I());
          for (; A(".");)
            (K(c), (d = W()), (a = b(S.memberExpression(a, ".", d))));
          A(":") &&
            (K(c),
            (d = W()),
            (a = b(S.memberExpression(a, ":", d))),
            X.scope && x("self"));
          return da(a);
        case "while":
          return (
            v(),
            (a = ca()),
            D("do"),
            X.scope && I(),
            (c = M()),
            X.scope && L(),
            D("end"),
            b(S.whileStatement(a, c))
          );
        case "for":
          v();
          c = W();
          X.scope && (I(), N(c));
          if (A("\x3d")) {
            d = ca();
            D(",");
            var e = ca(),
              f = A(",") ? ca() : null;
            D("do");
            a = M();
            D("end");
            X.scope && L();
            a = b(S.forNumericStatement(c, d, e, f, a));
          } else {
            for (d = [c]; A(",");) ((c = W()), X.scope && N(c), d.push(c));
            D("in");
            c = [];
            do ((a = ca()), c.push(a));
            while (A(","));
            D("do");
            a = M();
            D("end");
            X.scope && L();
            a = b(S.forGenericStatement(d, c, a));
          }
          return a;
        case "repeat":
          return (
            v(),
            X.scope && I(),
            (a = M()),
            D("until"),
            (c = ca()),
            X.scope && L(),
            b(S.repeatStatement(c, a))
          );
        case "break":
          return (v(), b(S.breakStatement()));
        case "do":
          return (
            v(),
            X.scope && I(),
            (a = M()),
            X.scope && L(),
            D("end"),
            b(S.doStatement(a))
          );
        case "goto":
          return (v(), Q());
      }
    if (
      qa.contextualGoto &&
      8 === aa.type &&
      "goto" === aa.value &&
      8 === sa.type &&
      "goto" !== sa.value
    )
      return (v(), Q());
    if (32 === aa.type && A("::"))
      return (
        (a = aa.value),
        (c = W()),
        X.scope && (x("::" + a + "::"), E(c, !0)),
        D("::"),
        b(S.labelStatement(c))
      );
    wa && xa.pop();
    if (!qa.emptyStatement || !A(";")) return T();
  }
  function Q() {
    var a = W();
    return b(S.gotoStatement(a));
  }
  function ea(a) {
    (a.inParens ||
      -1 ===
        ["Identifier", "MemberExpression", "IndexExpression"].indexOf(
          a.type,
        )) &&
      m(aa, ia.invalidVar, aa.value);
  }
  function T() {
    var a = aa,
      d,
      c;
    wa && (c = F());
    d = ma();
    if (null == d) return r(aa);
    if (0 <= ",\x3d".indexOf(aa.value)) {
      var a = [d],
        e = [];
      for (ea(d); A(",");)
        ((d = ma()),
          null == d && h("\x3cexpression\x3e", aa),
          ea(d),
          a.push(d));
      D("\x3d");
      do ((d = ca()), e.push(d));
      while (A(","));
      K(c);
      return b(S.assignmentStatement(a, e));
    }
    a: {
      switch (d.type) {
        case "CallExpression":
        case "TableCallExpression":
        case "StringCallExpression":
          e = !0;
          break a;
      }
      e = !1;
    }
    return e ? (K(c), b(S.callStatement(d))) : r(a);
  }
  function W() {
    H();
    var a = aa.value;
    8 !== aa.type && h("\x3cname\x3e", aa);
    v();
    return b(S.identifier(a));
  }
  function da(a, d) {
    var c = [];
    D("(");
    if (!A(")"))
      for (;;) {
        if (8 === aa.type) {
          var e = W();
          X.scope && N(e);
          c.push(e);
          if (A(",")) continue;
        } else 256 === aa.type ? c.push(ga()) : h("\x3cname\x3e or '...'", aa);
        D(")");
        break;
      }
    e = M();
    D("end");
    X.scope && L();
    return b(S.functionStatement(a, c, d || !1, e));
  }
  function U() {
    for (var a = [], d, c; ;) {
      H();
      if (32 === aa.type && A("["))
        ((d = ca()),
          D("]"),
          D("\x3d"),
          (c = ca()),
          a.push(b(S.tableKey(d, c))));
      else if (8 === aa.type)
        "\x3d" === sa.value
          ? ((d = W()), v(), (c = ca()), a.push(b(S.tableKeyString(d, c))))
          : ((c = ca()), a.push(b(S.tableValue(c))));
      else {
        if (null == (c = fa(0))) {
          xa.pop();
          break;
        }
        a.push(b(S.tableValue(c)));
      }
      if (0 <= ",;".indexOf(aa.value)) v();
      else break;
    }
    D("}");
    return b(S.tableConstructorExpression(a));
  }
  function ca() {
    var a = fa(0);
    if (null == a) h("\x3cexpression\x3e", aa);
    else return a;
  }
  function pa(a) {
    var d = a.charCodeAt(0),
      b = a.length;
    if (1 === b)
      switch (d) {
        case 94:
          return 12;
        case 42:
        case 47:
        case 37:
          return 10;
        case 43:
        case 45:
          return 9;
        case 38:
          return 6;
        case 126:
          return 5;
        case 124:
          return 4;
        case 60:
        case 62:
          return 3;
      }
    else if (2 === b)
      switch (d) {
        case 47:
          return 10;
        case 46:
          return 8;
        case 60:
        case 62:
          return "\x3c\x3c" === a || "\x3e\x3e" === a ? 7 : 3;
        case 61:
        case 126:
          return 3;
        case 111:
          return 1;
      }
    else if (97 === d && "and" === a) return 2;
    return 0;
  }
  function fa(a) {
    var d = aa.value,
      c,
      e;
    wa && (e = F());
    var f;
    f = aa;
    f =
      32 === f.type
        ? 0 <= "#-~".indexOf(f.value)
        : 4 === f.type
          ? "not" === f.value
          : !1;
    f &&
      (H(),
      v(),
      (c = fa(10)),
      null == c && h("\x3cexpression\x3e", aa),
      (c = b(S.unaryExpression(d, c))));
    null == c && ((c = ga()), null == c && (c = ma()));
    if (null == c) return null;
    for (;;) {
      d = aa.value;
      f = 32 === aa.type || 4 === aa.type ? pa(d) : 0;
      if (0 === f || f <= a) break;
      ("^" !== d && ".." !== d) || f--;
      v();
      f = fa(f);
      null == f && h("\x3cexpression\x3e", aa);
      wa && xa.push(e);
      c = b(S.binaryExpression(d, c, f));
    }
    return c;
  }
  function ma() {
    var a, d, c;
    wa && (c = F());
    if (8 === aa.type)
      ((d = aa.value), (a = W()), X.scope && E(a, -1 !== ba(ua[Aa], d)));
    else if (A("(")) ((a = ca()), D(")"), (a.inParens = !0));
    else return null;
    for (;;)
      if (32 === aa.type)
        switch (aa.value) {
          case "[":
            K(c);
            v();
            d = ca();
            D("]");
            a = b(S.indexExpression(a, d));
            break;
          case ".":
            K(c);
            v();
            d = W();
            a = b(S.memberExpression(a, ".", d));
            break;
          case ":":
            K(c);
            v();
            d = W();
            a = b(S.memberExpression(a, ":", d));
            K(c);
            a = na(a);
            break;
          case "(":
          case "{":
            K(c);
            a = na(a);
            break;
          default:
            return a;
        }
      else if (2 === aa.type) (K(c), (a = na(a)));
      else break;
    return a;
  }
  function na(a) {
    if (32 === aa.type)
      switch (aa.value) {
        case "(":
          qa.emptyStatement ||
            (aa.line !== va.line && m({}, ia.ambiguousSyntax, aa.value));
          v();
          var d = [],
            c = fa(0);
          for (null != c && d.push(c); A(",");) ((c = ca()), d.push(c));
          D(")");
          return b(S.callExpression(a, d));
        case "{":
          return (H(), v(), (d = U()), b(S.tableCallExpression(a, d)));
      }
    else if (2 === aa.type) return b(S.stringCallExpression(a, ga()));
    h("function arguments", aa);
  }
  function ga() {
    var a = aa.value,
      d = aa.type,
      c;
    wa && (c = F());
    if (d & 466)
      return (
        K(c),
        (c = Z.slice(aa.range[0], aa.range[1])),
        v(),
        b(S.literal(d, a, c))
      );
    if (4 === d && "function" === a)
      return (K(c), v(), X.scope && I(), da(null));
    if (A("{")) return (K(c), U());
  }
  function oa(d) {
    Z += String(d);
    ta = Z.length;
    return a;
  }
  function ha(a) {
    "undefined" !== typeof a && oa(a);
    Z &&
      "#!" === Z.substr(0, 2) &&
      (Z = Z.replace(/^.*/, function (a) {
        return a.replace(/./g, " ");
      }));
    ta = Z.length;
    wa = X.locations || X.ranges;
    sa = q();
    a = P();
    X.comments && (a.comments = la);
    X.scope && (a.globals = Ba);
    if (0 < xa.length)
      throw Error(
        "Location tracking failed. This is most likely a bug in luaparse",
      );
    return a;
  }
  a.version = "0.2.1";
  var Z,
    X,
    ta,
    qa,
    w = (a.defaultOptions = {
      wait: !1,
      comments: !0,
      scope: !1,
      locations: !1,
      ranges: !1,
      onCreateNode: null,
      onCreateScope: null,
      onDestroyScope: null,
      onLocalDeclaration: null,
      luaVersion: "5.1",
      extendedIdentifiers: !1,
    });
  a.tokenTypes = {
    EOF: 1,
    StringLiteral: 2,
    Keyword: 4,
    Identifier: 8,
    NumericLiteral: 16,
    Punctuator: 32,
    BooleanLiteral: 64,
    NilLiteral: 128,
    VarargLiteral: 256,
  };
  var ia = (a.errors = {
      unexpected: "unexpected %1 '%2' near '%3'",
      expected: "'%1' expected near '%2'",
      expectedToken: "%1 expected near '%2'",
      unfinishedString: "unfinished string near '%1'",
      malformedNumber: "malformed number near '%1'",
      invalidVar: "invalid left-hand side of assignment near '%1'",
      decimalEscapeTooLarge: "decimal escape too large near '%1'",
      invalidEscape: "invalid escape sequence near '%1'",
      hexadecimalDigitExpected: "hexadecimal digit expected near '%1'",
      braceExpected: "missing '%1' near '%2'",
      tooLargeCodepoint: "UTF-8 value too large near '%1'",
      unfinishedLongString:
        "unfinished long string (starting at line %1) near '%2'",
      unfinishedLongComment:
        "unfinished long comment (starting at line %1) near '%2'",
      ambiguousSyntax:
        "ambiguous syntax (function call x new statement) near '%1'",
    }),
    S = (a.ast = {
      labelStatement: function (a) {
        return { type: "LabelStatement", label: a };
      },
      breakStatement: function () {
        return { type: "BreakStatement" };
      },
      gotoStatement: function (a) {
        return { type: "GotoStatement", label: a };
      },
      returnStatement: function (a) {
        return { type: "ReturnStatement", arguments: a };
      },
      ifStatement: function (a) {
        return { type: "IfStatement", clauses: a };
      },
      ifClause: function (a, d) {
        return { type: "IfClause", condition: a, body: d };
      },
      elseifClause: function (a, d) {
        return { type: "ElseifClause", condition: a, body: d };
      },
      elseClause: function (a) {
        return { type: "ElseClause", body: a };
      },
      whileStatement: function (a, d) {
        return { type: "WhileStatement", condition: a, body: d };
      },
      doStatement: function (a) {
        return { type: "DoStatement", body: a };
      },
      repeatStatement: function (a, d) {
        return { type: "RepeatStatement", condition: a, body: d };
      },
      localStatement: function (a, d) {
        return { type: "LocalStatement", variables: a, init: d };
      },
      assignmentStatement: function (a, d) {
        return { type: "AssignmentStatement", variables: a, init: d };
      },
      callStatement: function (a) {
        return { type: "CallStatement", expression: a };
      },
      functionStatement: function (a, d, b, c) {
        return {
          type: "FunctionDeclaration",
          identifier: a,
          isLocal: b,
          parameters: d,
          body: c,
        };
      },
      forNumericStatement: function (a, d, b, c, e) {
        return {
          type: "ForNumericStatement",
          variable: a,
          start: d,
          end: b,
          step: c,
          body: e,
        };
      },
      forGenericStatement: function (a, d, b) {
        return {
          type: "ForGenericStatement",
          variables: a,
          iterators: d,
          body: b,
        };
      },
      chunk: function (a) {
        return { type: "Chunk", body: a };
      },
      identifier: function (a) {
        return { type: "Identifier", name: a };
      },
      literal: function (a, d, b) {
        return {
          type:
            2 === a
              ? "StringLiteral"
              : 16 === a
                ? "NumericLiteral"
                : 64 === a
                  ? "BooleanLiteral"
                  : 128 === a
                    ? "NilLiteral"
                    : "VarargLiteral",
          value: d,
          raw: b,
        };
      },
      tableKey: function (a, d) {
        return { type: "TableKey", key: a, value: d };
      },
      tableKeyString: function (a, d) {
        return { type: "TableKeyString", key: a, value: d };
      },
      tableValue: function (a) {
        return { type: "TableValue", value: a };
      },
      tableConstructorExpression: function (a) {
        return { type: "TableConstructorExpression", fields: a };
      },
      binaryExpression: function (a, d, b) {
        return {
          type:
            "and" === a || "or" === a
              ? "LogicalExpression"
              : "BinaryExpression",
          operator: a,
          left: d,
          right: b,
        };
      },
      unaryExpression: function (a, d) {
        return { type: "UnaryExpression", operator: a, argument: d };
      },
      memberExpression: function (a, d, b) {
        return { type: "MemberExpression", indexer: d, identifier: b, base: a };
      },
      indexExpression: function (a, d) {
        return { type: "IndexExpression", base: a, index: d };
      },
      callExpression: function (a, d) {
        return { type: "CallExpression", base: a, arguments: d };
      },
      tableCallExpression: function (a, d) {
        return { type: "TableCallExpression", base: a, arguments: d };
      },
      stringCallExpression: function (a, d) {
        return { type: "StringCallExpression", base: a, argument: d };
      },
      comment: function (a, d) {
        return { type: "Comment", value: a, raw: d };
      },
    }),
    Y = Array.prototype.slice,
    ba = function (a, d) {
      for (var b = 0, c = a.length; b < c; ++b) if (a[b] === d) return b;
      return -1;
    },
    V,
    aa,
    va,
    sa,
    la,
    ja,
    ka,
    ra;
  a.lex = q;
  var ua,
    Aa,
    Ba,
    xa = [],
    wa;
  G.prototype.complete = function () {
    X.locations &&
      ((this.loc.end.line = va.lastLine || va.line),
      (this.loc.end.column = va.range[1] - (va.lastLineStart || va.lineStart)));
    X.ranges && (this.range[1] = va.range[1]);
  };
  G.prototype.bless = function (a) {
    if (this.loc) {
      var d = this.loc;
      a.loc = {
        start: { line: d.start.line, column: d.start.column },
        end: { line: d.end.line, column: d.end.column },
      };
    }
    this.range && (a.range = [this.range[0], this.range[1]]);
  };
  a.parse = function (b, e) {
    "undefined" === typeof e &&
      "object" === typeof b &&
      ((e = b), (b = void 0));
    e || (e = {});
    Z = b || "";
    X = d(w, e);
    V = 0;
    ka = 1;
    ra = 0;
    ta = Z.length;
    ua = [[]];
    Aa = 0;
    Ba = [];
    xa = [];
    if (!(qa = Da[X.luaVersion]))
      throw Error(c("Lua version '%1' not supported", X.luaVersion));
    X.comments && (la = []);
    return X.wait ? a : ha();
  };
  var Da = {
    5.1: {},
    5.2: {
      labels: !0,
      emptyStatement: !0,
      hexEscapes: !0,
      skipWhitespaceEscape: !0,
      strictEscapes: !0,
    },
    5.3: {
      labels: !0,
      emptyStatement: !0,
      hexEscapes: !0,
      skipWhitespaceEscape: !0,
      strictEscapes: !0,
      unicodeEscapes: !0,
      bitwiseOperators: !0,
      integerDivision: !0,
    },
    LuaJIT: {
      labels: !0,
      contextualGoto: !0,
      hexEscapes: !0,
      skipWhitespaceEscape: !0,
      strictEscapes: !0,
      unicodeEscapes: !0,
    },
  };
  a.write = oa;
  a.end = ha;
});
