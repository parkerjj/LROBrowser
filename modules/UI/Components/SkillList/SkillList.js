define(
  "UI/Components/SkillList/SkillList",
  "require DB/DBManager Engine/SessionStorage Utils/jquery Core/Client Core/Preferences Renderer/Renderer DB/Status/StatusState DB/Jobs/JobConst Renderer/Camera Renderer/SpriteRenderer Controls/MouseEventHandler Preferences/Graphics UI/Components/ChatBox/ChatBox UI/UIManager UI/UIComponent UI/Components/SkillTargetSelection/SkillTargetSelection UI/Components/SkillDescription/SkillDescription text!./SkillList.html text!./SkillList.css".split(
    " ",
  ),
  function (a) {
    function b(a) {
      a.stopImmediatePropagation();
      return !1;
    }
    function c(a) {
      var b,
        c = U.list.length;
      if (void 0 === a) return null;
      for (b = 0; b < c; ++b) if (U.list[b].SKID == a) return U.list[b];
      return null;
    }
    function d() {
      var a = L(this).index();
      ca.tab = parseInt(a, 10);
      U.ui.find(".tabs button").removeClass("active");
      this.classList.add("active");
      if (ca.treeView) U.buildSkillTree();
      else {
        U.ui.find(".content table").empty();
        for (var a = 0, b = U.list.length; a < b; ++a) U.addSkill(U.list[a]);
      }
      u();
    }
    function e() {
      var a = U.ui,
        b = a.position().top,
        c = a.position().left,
        d = 0,
        e = 0,
        f;
      f = setInterval(function () {
        var a = Math.floor((P.screen.x - c - -6) / 32),
          f = Math.floor((P.screen.y - b - 32) / 32),
          a = Math.min(Math.max(a, 8), 8),
          f = Math.min(Math.max(f, 4), 10);
        if (a !== d || f !== e) (q(a, f), (d = a), (e = f));
      }, 30);
      L(window).on("mouseup.resize", function (a) {
        1 === a.which && (clearInterval(f), L(window).off("mouseup.resize"));
      });
    }
    function m() {
      na != ga &&
        R.showPromptBox(J.getMessage(1377), "ok", "cancel", function () {
          for (var a in ma)
            for (var b = 0, c = ma[a]; b < c; b++) U.onIncreaseSkill(a);
          h();
        });
    }
    function h() {
      ma = {};
      na != ga && ((ga = na), U.updateSkpoints());
      if (ca.treeView) U.buildSkillTree();
      else {
        U.ui.find(".content table").empty();
        for (var a = 0, b = U.list.length; a < b; ++a) U.addSkill(U.list[a]);
      }
    }
    function r() {
      ca.showDesc = !ca.showDesc;
      x.loadFile(
        J.INTERFACE_PATH + "checkbox_" + (ca.showDesc ? "1" : "0") + ".bmp",
        function (a) {
          U.ui.find(".show_descr").css("backgroundImage", "url(" + a + ")");
        },
      );
    }
    function q(a, b) {
      a = Math.min(Math.max(a, 8), 8);
      b = Math.min(Math.max(b, 4), 10);
      U.ui.find(".content").css({ width: 32 * a, height: 32 * b });
    }
    function k() {
      U.ui.hide();
    }
    function g() {
      U.ui.toggleClass("tree");
      ca.treeView = U.ui.hasClass("tree");
      ca.treeView
        ? (E.render(ta),
          U.ui.find(".content").css("width", ""),
          U.ui.find(".content").css("height", ""))
        : (E.stop(ta), q(ca.width, ca.height));
      if (ca.treeView) U.buildSkillTree();
      else {
        U.ui.find(".content table").empty();
        for (var a = 0, b = U.list.length; a < b; ++a) U.addSkill(U.list[a]);
      }
      u();
    }
    function t() {
      U.ui.find(".prereq").removeClass("prereq");
      U.ui.find(".preNumber").hide();
    }
    function l(a) {
      a = c(a);
      if (null != a && "_NeedSkillList" in a)
        for (
          var b = $jscomp.makeIterator(a._NeedSkillList), d = b.next();
          !d.done;
          d = b.next()
        ) {
          var d = d.value,
            e = U.ui.find(".skill.id" + d[0] + ":first");
          if (e.length)
            (e.addClass("prereq"), e.find(".preNumber").show().html(d[1]));
          else
            for (e = a.tab - 1; 0 <= e; e--)
              U.ui.find(".tabs button").eq(e).addClass("prereq");
          l(d[0]);
        }
    }
    function f() {
      var a = this.parentNode.parentNode.getAttribute("data-index"),
        b = c(parseInt(a, 10));
      3 != b.tab &&
        (U.ui.find(".skill.id" + a + ":first").addClass("prereq"),
        null != b && l(b.SKID));
    }
    function n() {
      X ||
        p(
          parseInt(this.parentNode.parentNode.getAttribute("data-index"), 10),
          1,
        );
    }
    function p(a, b) {
      b = void 0 === b ? 1 : b;
      var d = c(a);
      if (3 != d.tab) {
        a = U.ui.find(".skill.id" + a + ":first");
        if (0 > ga - b || null == d || d.level + ma[d.SKID] + b > d.MaxLv)
          return 0;
        if (!d.upgradable) {
          var e = d._NeedSkillList.length,
            f = 0;
          if (!e) return 0;
          for (
            var g = $jscomp.makeIterator(d._NeedSkillList), h = g.next();
            !h.done;
            h = g.next()
          ) {
            var k = h.value,
              h = k[0],
              l = k[1],
              k = c(k[0]);
            if (null == k || k.level + ma[k.SKID] >= l) f++;
            else {
              for (var m = l - k.level, n = 0; n < m; n++) p(h);
              k.level + ma[k.SKID] >= l && f++;
            }
          }
          if (f < e) return 0;
        }
        ma[d.SKID] = d.SKID in ma ? ma[d.SKID] + b : b;
        ga -= b;
        d.bSeperateLv
          ? a
              .find(".level .max")
              .addClass("tempLevel")
              .text(d.level + ma[d.SKID])
          : a
              .find(".level .current")
              .addClass("tempLevel")
              .text(d.level + ma[d.SKID]);
        a.removeClass("active passive disabled");
        a.addClass(d.type ? "active" : "passive");
        U.updateSkpoints();
        d.level + ma[d.SKID] == d.MaxLv &&
          a.find(".levelupcontainer .levelup").hide();
        return 1;
      }
    }
    function u() {
      for (var a in ma) {
        var b = c(a),
          d = U.ui.find(".skill.id" + a + ":first");
        null != b &&
          ca.tab === b.tab &&
          (b.bSeperateLv
            ? d
                .find(".level .max")
                .addClass("tempLevel")
                .text(b.level + ma[b.SKID])
            : d
                .find(".level .current")
                .addClass("tempLevel")
                .text(b.level + ma[b.SKID]),
          d.removeClass("active passive disabled"),
          d.addClass(b.type ? "active" : "passive"));
      }
    }
    function v() {
      var a = L(this).parent();
      a.hasClass("skill") || (a = a.parent());
      U.useSkillID(parseInt(a.data("index"), 10), a.find(".current").text());
    }
    function A() {
      if (ca.showDesc) {
        var a = L(this);
        a.hasClass("skill") || (a = a.parent());
        if ((a = c(parseInt(a.data("index"), 10))))
          T.uid === a.SKID ? T.remove() : (T.append(), T.setSkill(a.SKID));
      } else D();
    }
    function D() {
      L("#SkillDescription").is(":visible") && T.remove();
    }
    function B() {
      var a = L(this).parent();
      a.hasClass("skill") || (a = a.parent());
      U.ui.find(".skill").removeClass("selected");
      a.addClass("selected");
    }
    function O(a) {
      var d = parseInt(this.getAttribute("data-index"), 10),
        d = c(d),
        e = L(this).find(".current").text();
      if (!(d && d.level && d.type && e)) return b(a);
      X = !0;
      var f = new Image();
      f.src = this.firstChild.firstChild.src;
      a.originalEvent.dataTransfer.setDragImage(f, 12, 12);
      a.originalEvent.dataTransfer.setData(
        "Text",
        JSON.stringify(
          (window._OBJ_DRAG_ = {
            type: "skill",
            from: "SkillList",
            data: d,
            level: e,
          }),
        ),
      );
    }
    function C() {
      X = !1;
      delete window._OBJ_DRAG_;
    }
    function y() {
      var a = parseInt(
          this.parentNode.parentNode.parentNode.getAttribute("data-index"),
          10,
        ),
        a = c(a),
        b = a._level;
      b < a.level &&
        ((a._level += 1),
        L("#SkillList .selected .current").text(parseInt(b) + 1));
    }
    function z() {
      var a = parseInt(
          this.parentNode.parentNode.parentNode.getAttribute("data-index"),
          10,
        ),
        a = c(a),
        b = a._level;
      1 < b &&
        (--a._level, L("#SkillList .selected .current").text(parseInt(b) - 1));
    }
    var J = a("DB/DBManager"),
      I = a("Engine/SessionStorage"),
      L = a("Utils/jquery"),
      x = a("Core/Client"),
      N = a("Core/Preferences"),
      E = a("Renderer/Renderer"),
      F = a("DB/Status/StatusState"),
      G = a("DB/Jobs/JobConst"),
      H = a("Renderer/Camera"),
      K = a("Renderer/SpriteRenderer"),
      P = a("Controls/MouseEventHandler"),
      M = a("Preferences/Graphics");
    a("UI/Components/ChatBox/ChatBox");
    var R = a("UI/UIManager"),
      Q = a("UI/UIComponent"),
      ea = a("UI/Components/SkillTargetSelection/SkillTargetSelection"),
      T = a("UI/Components/SkillDescription/SkillDescription"),
      W = a("text!./SkillList.html"),
      da = a("text!./SkillList.css"),
      U = new Q("SkillList", W, da);
    U.TAB = { FIRST: 0, SECOND: 1, THIRD: 2, ETC: 3 };
    var ca = N.get(
      "SkillList",
      {
        x: 100,
        y: 100,
        width: 8,
        height: 8,
        show: !1,
        showDesc: !0,
        treeView: !0,
        tab: U.TAB.FIRST,
      },
      1.3,
    );
    U.list = [];
    var pa,
      fa,
      ma = {},
      na = 0,
      ga = 0,
      oa,
      ha = 0,
      Z = 0,
      X = !1;
    U.init = function () {
      pa = this.ui.find("canvas")[0].getContext("2d");
      this.ui.find(".titlebar .base").mousedown(b);
      this.ui.find(".footer .extend").mousedown(e);
      this.ui.find(".tabs button").mousedown(d);
      this.ui.find(".titlebar .close").click(k);
      this.ui.find(".titlebar .mini").click(g);
      this.ui.find(".footer .reset").click(h);
      this.ui.find(".footer .apply").click(m);
      fa = this.ui.find(".btn.levelup").detach().click(n);
      oa = L("#lvlup_job").detach();
      oa.click(function () {
        oa.detach();
        U.ui.show();
        U.ui.parent().append(U.ui);
        U.ui.is(":visible") && ca.treeView && E.render(ta);
      }).mousedown(b);
      this.ui
        .on("dblclick", ".skill .icon, .skill .name", v)
        .on("mouseover", ".skill", A)
        .on("mouseout", "", D)
        .on("mousedown", ".selectable", B)
        .on("dragstart", ".skill", O)
        .on("dragend", ".skill", C)
        .on("click", ".selected .arw_left", z)
        .on("click", ".selected .arw_right", y);
      this.setSkills();
      U.ui
        .on("mouseup", ".skill .icon img", n)
        .on("mouseover", ".skill .icon img", f)
        .on("mouseleave", ".skill .icon img", t);
      this.ui.find(".show_descr").mousedown(r);
      this.draggable(this.ui.find(".titlebar"));
      this.ui.css("transform", "scale(" + M.zoom / 100 + ")");
    };
    U.onAppend = function () {
      ca.show || this.ui.hide();
      this.ui.css({
        top: Math.min(Math.max(0, ca.y), (E.height - this.ui.height()) / 2),
        left: Math.min(Math.max(0, ca.x), (E.width - this.ui.width()) / 2),
      });
      x.loadFile(
        J.INTERFACE_PATH + "checkbox_" + (ca.showDesc ? "1" : "0") + ".bmp",
        function (a) {
          U.ui.find(".show_descr").css("backgroundImage", "url(" + a + ")");
        },
      );
      this.ui.find("canvas").is(":visible") && ca.treeView && E.render(ta);
      this.ui
        .find(".tabs button")
        .eq(ca.tab || 0)
        .addClass("active");
      0 == U.list.length && this.setSkills();
      if (ca.treeView) this.buildSkillTree();
      else {
        U.ui.find(".content table").empty();
        for (var a = 0, b = U.list.length; a < b; ++a) this.addSkill(U.list[a]);
      }
    };
    U.onRemove = function () {
      oa.detach();
      ca.treeView && E.stop(ta);
      ca.show = this.ui.is(":visible");
      ca.y = parseInt(this.ui.css("top"), 10);
      ca.x = parseInt(this.ui.css("left"), 10);
      ca.width = Math.floor(this.ui.find(".content").width() / 32);
      ca.height = Math.floor(this.ui.find(".content").height() / 32);
      ca.save();
    };
    U.clean = function () {
      var a, b;
      a = 0;
      for (b = U.list.length; a < b; ++a) this.onUpdateSkill(U.list[a].SKID, 0);
      U.list.length = 0;
      this.ui.find(".content table").empty();
    };
    U.toggle = function () {
      this.ui.toggle();
      this.ui.is(":visible")
        ? (ca.treeView && (h(), E.render(ta)), this.focus(), oa.detach())
        : ca.treeView &&
          (L("#SkillDescription").is(":visible") && D(), E.stop(ta));
    };
    U.onShortCut = function (a) {
      switch (a.cmd) {
        case "TOGGLE":
          this.toggle();
      }
    };
    var ta = (function () {
      var a = 0,
        b = 0,
        c = new Float32Array([1, 1, 1, 1]),
        d = new Float32Array(4),
        e = {
          tick: 0,
          frame: 0,
          repeat: !0,
          play: !0,
          next: !1,
          delay: 0,
          save: !1,
        },
        f =
          F.EffectState.FALCON |
          F.EffectState.RIDING |
          F.EffectState.DRAGON1 |
          F.EffectState.DRAGON2 |
          F.EffectState.DRAGON3 |
          F.EffectState.DRAGON4 |
          F.EffectState.DRAGON5 |
          F.EffectState.MADOGEAR |
          F.EffectState.CART1 |
          F.EffectState.CART2 |
          F.EffectState.CART3 |
          F.EffectState.CART4 |
          F.EffectState.CART5,
        g =
          F.EffectState.CART1 |
          F.EffectState.CART2 |
          F.EffectState.CART3 |
          F.EffectState.CART4 |
          F.EffectState.CART5;
      return function () {
        var h = I.Entity;
        if (!(0 < h.tranfrom_bjob)) {
          var k = h.direction,
            l = h.headDir,
            m = h.action,
            n = h.animation;
          if (h.effectState !== a || b !== I.Entity.cart)
            ((a = h.effectState),
              (b = I.Entity.cart),
              a & f || b
                ? U.ui.find(".removeOption").show()
                : U.ui.find(".removeOption").hide(),
              a & g || b
                ? U.ui.find(".cartList").show()
                : U.ui.find(".cartList").hide());
          H.direction = 4;
          h.direction = 3;
          h.headDir = Z;
          E.tick > ha + 1e3 && ((h.headDir = 1 < Z ? 0 : Z + 1), (ha = E.tick));
          Z = h.headDir;
          h.action = h.ACTION.SIT;
          h.animation = e;
          d.set(h.effectColor);
          h.effectColor.set(c);
          K.bind2DContext(pa, 30, 130);
          pa.clearRect(0, 0, pa.canvas.width, pa.canvas.height);
          h.renderEntity();
          h.direction = k;
          h.headDir = l;
          h.action = m;
          h.animation = n;
          h.effectColor.set(d);
        }
      };
    })();
    U.updateSkills = function (b) {
      var c, d;
      this.ui.find(".content table").empty();
      c = 0;
      for (d = U.list.length; c < d; ++c)
        3 == U.list[c].tab && (U.list.splice(c, 1), --d, --c);
      c = 0;
      for (d = b.length; c < d; ++c) this.updateOneSkill(b[c]);
      if (ca.treeView) this.buildSkillTree();
      else
        for (
          U.ui.find(".content table").empty(), c = 0, d = U.list.length;
          c < d;
          ++c
        )
          this.addSkill(U.list[c]);
      a("UI/Components/vbk/vbk").updateSkill();
    };
    U.updateOneSkill = function (a) {
      if (
        void 0 ===
        U.list.find(function (b) {
          b.SKID == a.SKID &&
            ((b.type = a.type),
            (b._level = a.level),
            (b.level = a.level),
            (b.spcost = a.spcost),
            (b.attackRange = a.attackRange),
            (b.upgradable = a.upgradable),
            (b.ready = !0));
          return b.SKID == a.SKID;
        })
      ) {
        var b = J.getSkillInfo(a.SKID);
        null != b &&
          ((b.SKID = a.SKID),
          (b.type = a.type),
          (b._level = a.level),
          (b.level = a.level),
          (b.spcost = a.spcost),
          (b.attackRange = a.attackRange),
          (b.upgradable = a.upgradable),
          (b.tab = 3),
          (b.ready = !0),
          U.list.push(b));
      }
    };
    U.buildSkillList = function (a, b) {
      var d = J.getSkillTreePos(a),
        e;
      for (e in d)
        if (((d = J.getSkillTreePos(a, e)), !c(d))) {
          var f = J.getSkillInfo(d);
          f.SKID = d;
          f.type = 0;
          f.level = 0;
          f.DelayTM = 0;
          f.startTickCD = 0;
          f.spcost = 0;
          f.attackRange = 0;
          f.upgradable = 0;
          f.tab =
            a <= G.THIEF ||
            (a >= G.NOVICE_H && a <= G.THIEF_H) ||
            (a >= G.NOVICE_B && a <= G.THIEF_B) ||
            a == G.TAEKWON ||
            (a >= G.GUNSLINGER && a <= G.NINJA) ||
            (a >= G.DO_SUMMONER && a <= G.DO_CART_SUMMONER_B)
              ? U.TAB.FIRST
              : (a >= G.KNIGHT && a <= G.SUMMER) ||
                  (a >= G.KNIGHT_H && a <= G.CRUSADER2_H) ||
                  (a >= G.KNIGHT_B && a <= G.CRUSADER2_B) ||
                  (a >= G.STAR && a <= G.LINKER) ||
                  (a >= G.KAGEROU && a <= G.FROG_OBORO)
                ? U.TAB.SECOND
                : a >= G.RUNE_KNIGHT && a <= G.STAR_EMPEROR2_B
                  ? U.TAB.THIRD
                  : U.TAB.ETC;
          b[f.tab]++;
          U.list.push(f);
        }
      a in J.JobInheritList &&
        (1 < J.JobInheritList[a].length
          ? (U.buildSkillList(J.JobInheritList[a][1], b),
            U.buildSkillList(J.JobInheritList[a][0], b))
          : U.buildSkillList(J.JobInheritList[a], b));
    };
    U.setSkills = function () {
      var a,
        b,
        c = [0, 0, 0, 1];
      a = 0;
      for (b = U.list.length; a < b; ++a) this.onUpdateSkill(U.list[a].SKID, 0);
      U.list.length = 0;
      this.ui.find(".content table").empty();
      U.buildSkillList(I.Character.job, c);
      a = 0;
      for (b = c.length; a < b; ++a)
        c[a]
          ? U.ui.find(".tabs button").eq(a).show()
          : U.ui.find(".tabs button").eq(a).hide();
    };
    U.getSkillPosTree = function (a, b) {
      var d = J.getSkillTreePos(a, b),
        d = c(d);
      if (null != d && d.tab == ca.tab) return d;
      if (a in J.JobInheritList)
        if (1 < J.JobInheritList[a].length) {
          d = U.getSkillPosTree(J.JobInheritList[a][1], b);
          a = U.getSkillPosTree(J.JobInheritList[a][0], b);
          if (-1 != d) return d;
          if (-1 != a) return a;
        } else return U.getSkillPosTree(J.JobInheritList[a], b);
      return -1;
    };
    U.buildSkillTree = function (a) {
      U.ui.find(".content table").empty();
      if (3 == ca.tab) {
        var b,
          c = 0,
          d,
          e;
        b = 0;
        for (d = U.list.length; b < d; ++b)
          if (3 == U.list[b].tab) {
            a = U.list[b];
            if (U.ui.find(".skill.id" + a.SKID + ":first").length) {
              U.updateSkill(a);
              return;
            }
            var f = J.getSkillInfo(a.SKID),
              g = a.level ? (a.type ? "active" : "passive") : "disabled",
              h = fa.clone(!0);
            e = L(
              '\x3ctr class\x3d"skill id' +
                a.SKID +
                " " +
                g +
                " pos" +
                b +
                '" data-index\x3d"' +
                a.SKID +
                '" draggable\x3d"true"\x3e\x3ctd class\x3d"icon"\x3e\x3cimg src\x3d"data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw\x3d\x3d" width\x3d"24" height\x3d"24" /\x3e\x3c/td\x3e\x3ctd class\x3d"levelupcontainer"\x3e\x3c/td\x3e\x3ctd class\x3dselectable\x3e\x3cdiv class\x3d"name"\x3e' +
                L.escape(
                  9 < f.SkillName.length
                    ? f.SkillName.substring(0, 6) + "..."
                    : f.SkillName,
                ) +
                '\x3cbr/\x3e\x3cbr/\x3e\x3cbr/\x3e\x3c/div\x3e\x3cdiv class\x3d"level"\x3e' +
                (f.bSeperateLv
                  ? '\x3cspan class\x3d"arw_left" \x3e\x3c/span\x3e\x3cspan class\x3d"current"\x3e' +
                    a._level +
                    '\x3c/span\x3e / \x3cspan class\x3d"max"\x3e' +
                    a.level +
                    '\x3c/span\x3e\x3cspan class\x3d"arw_right"\x3e\x3c/span\x3e'
                  : '\x3cspan class\x3d"current"\x3e' +
                    a.level +
                    "\x3c/span\x3e") +
                '\x3c/div\x3e\x3c/td\x3e\x3ctd class\x3d"preNumber"\x3e\x3c/td\x3e\x3c/tr\x3e',
            );
            a.upgradable && na ? e.addClass("upgradable") : h.hide();
            x.loadFile(
              J.INTERFACE_PATH + "basic_interface/arw_left.bmp",
              function (a) {
                e.find(".arw_left").attr(
                  "style",
                  "background-image:url(" +
                    a +
                    ");background-repeat:no-repeat;background-position:center;",
                );
              },
            );
            x.loadFile(
              J.INTERFACE_PATH + "basic_interface/arw_right.bmp",
              function (a) {
                e.find(".arw_right").attr(
                  "style",
                  "background-image:url(" +
                    a +
                    ");background-repeat:no-repeat;background-position:center;",
                );
              },
            );
            e.find(".levelupcontainer").append(h);
            U.parseHTML.call(h);
            U.ui.find(".content table").append(e);
            x.loadFile(
              J.INTERFACE_PATH + "item/" + f.Name + ".bmp",
              function (a) {
                e.find(".icon img").attr("src", a);
              },
            );
            c++;
          }
        a = 42 - c;
        if (0 < a)
          for (b = 0; b < a; ++b)
            ((e = L(
              '\x3ctr class\x3d"skill emptyCell pos' +
                b +
                '" draggable\x3d"false"\x3e\x3ctd class\x3d"icon"\x3e\x3c/td\x3e\x3c/tr\x3e',
            )),
              U.ui.find(".content table").append(e));
      } else
        for (b = {}, c = 0; 42 > c; b = { element: b.element }, ++c)
          if (
            ((b.element = void 0),
            -1 != (a = U.getSkillPosTree(I.Character.job, c)))
          ) {
            if (U.ui.find(".skill.id" + a.SKID + ":first").length) {
              U.updateSkill(a);
              break;
            }
            f = J.getSkillInfo(a.SKID);
            g = a.level ? (a.type ? "active" : "passive") : "disabled";
            h = fa.clone(!0);
            b.element = L(
              '\x3ctr class\x3d"skill id' +
                a.SKID +
                " " +
                g +
                " pos" +
                c +
                '" data-index\x3d"' +
                a.SKID +
                '" draggable\x3d"true"\x3e\x3ctd class\x3d"icon"\x3e\x3cimg src\x3d"data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw\x3d\x3d" width\x3d"24" height\x3d"24" /\x3e\x3c/td\x3e\x3ctd class\x3d"levelupcontainer"\x3e\x3c/td\x3e\x3ctd class\x3dselectable\x3e\x3cdiv class\x3d"name"\x3e' +
                L.escape(
                  9 < f.SkillName.length
                    ? f.SkillName.substring(0, 6) + "..."
                    : f.SkillName,
                ) +
                '\x3cbr/\x3e\x3cbr/\x3e\x3cbr/\x3e\x3c/div\x3e\x3cdiv class\x3d"level"\x3e' +
                (f.bSeperateLv
                  ? '\x3cspan class\x3d"arw_left" \x3e\x3c/span\x3e\x3cspan class\x3d"current"\x3e' +
                    a._level +
                    '\x3c/span\x3e / \x3cspan class\x3d"max"\x3e' +
                    a.level +
                    '\x3c/span\x3e\x3cspan class\x3d"arw_right"\x3e\x3c/span\x3e'
                  : '\x3cspan class\x3d"current"\x3e' +
                    a.level +
                    "\x3c/span\x3e") +
                '\x3c/div\x3e\x3c/td\x3e\x3ctd class\x3d"preNumber"\x3e\x3c/td\x3e\x3c/tr\x3e',
            );
            a.upgradable && na ? b.element.addClass("upgradable") : h.hide();
            x.loadFile(
              J.INTERFACE_PATH + "basic_interface/arw_left.bmp",
              (function (a) {
                return function (b) {
                  a.element
                    .find(".arw_left")
                    .attr(
                      "style",
                      "background-image:url(" +
                        b +
                        ");background-repeat:no-repeat;background-position:center;",
                    );
                };
              })(b),
            );
            x.loadFile(
              J.INTERFACE_PATH + "basic_interface/arw_right.bmp",
              (function (a) {
                return function (b) {
                  a.element
                    .find(".arw_right")
                    .attr(
                      "style",
                      "background-image:url(" +
                        b +
                        ");background-repeat:no-repeat;background-position:center;",
                    );
                };
              })(b),
            );
            b.element.find(".levelupcontainer").append(h);
            U.parseHTML.call(h);
            U.ui.find(".content table").append(b.element);
            x.loadFile(
              J.INTERFACE_PATH + "item/" + f.Name + ".bmp",
              (function (a) {
                return function (b) {
                  a.element.find(".icon img").attr("src", b);
                };
              })(b),
            );
          } else
            ((b.element = L(
              '\x3ctr class\x3d"skill emptyCell pos' +
                c +
                '" draggable\x3d"false"\x3e\x3ctd class\x3d"icon"\x3e\x3c/td\x3e\x3c/tr\x3e',
            )),
              U.ui.find(".content table").append(b.element));
    };
    U.addSkill = function (a) {
      if (a.tab === ca.tab && a.SKID in J.getAllSkillInfo())
        if (U.ui.find(".skill.id" + a.SKID + ":first").length) U.updateSkill(a);
        else {
          var b = J.getSkillInfo(a.SKID),
            c = a.level ? (a.type ? "active" : "passive") : "disabled",
            d = fa.clone(!0),
            e = L(
              '\x3ctr class\x3d"skill id' +
                a.SKID +
                " " +
                c +
                '" data-index\x3d"' +
                a.SKID +
                '" draggable\x3d"true"\x3e\x3ctd class\x3d"icon"\x3e\x3cimg src\x3d"data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw\x3d\x3d" width\x3d"24" height\x3d"24" /\x3e\x3c/td\x3e\x3ctd class\x3d"levelupcontainer"\x3e\x3c/td\x3e\x3ctd class\x3dselectable\x3e\x3cdiv class\x3d"name"\x3e' +
                L.escape(b.SkillName) +
                '\x3cbr/\x3e\x3cspan class\x3d"level"\x3e' +
                (b.bSeperateLv
                  ? '\x3cspan class\x3d"arw_left" \x3e\x3c/span\x3eLv : \x3cspan class\x3d"current"\x3e' +
                    a._level +
                    '\x3c/span\x3e / \x3cspan class\x3d"max"\x3e' +
                    a.level +
                    '\x3c/span\x3e\x3cspan class\x3d"arw_right"\x3e\x3c/span\x3e'
                  : 'Lv : \x3cspan class\x3d"current"\x3e' +
                    a.level +
                    "\x3c/span\x3e") +
                '\x3c/span\x3e\x3c/div\x3e\x3c/td\x3e\x3ctd class\x3d"selectable type"\x3e\x3cdiv class\x3d"consume"\x3e' +
                (a.type
                  ? 'Sp : \x3cspan class\x3d"spcost"\x3e' +
                    a.spcost +
                    "\x3c/span\x3e"
                  : "\u88ab\u52a8") +
                "\x3c/div\x3e\x3c/td\x3e\x3c/tr\x3e",
            );
          (a.upgradable && na) || d.hide();
          x.loadFile(
            J.INTERFACE_PATH + "basic_interface/arw_left.bmp",
            function (a) {
              e.find(".arw_left").attr(
                "style",
                "background-image:url(" +
                  a +
                  ");background-repeat:no-repeat;background-position:center;",
              );
            },
          );
          x.loadFile(
            J.INTERFACE_PATH + "basic_interface/arw_right.bmp",
            function (a) {
              e.find(".arw_right").attr(
                "style",
                "background-image:url(" +
                  a +
                  ");background-repeat:no-repeat;background-position:center;",
              );
            },
          );
          e.find(".levelupcontainer").append(d);
          U.parseHTML.call(d);
          U.ui.find(".content table").append(e);
          x.loadFile(
            J.INTERFACE_PATH + "item/" + b.Name + ".bmp",
            function (a) {
              e.find(".icon img").attr("src", a);
            },
          );
        }
    };
    U.removeSkill = function () {};
    U.updateSkill = function (a) {
      var b = c(a.SKID);
      b &&
        ((b.level = a.level),
        (b.spcost = a.spcost),
        (b.attackRange = a.attackRange),
        (b.upgradable = a.upgradable),
        (b = this.ui.find(".skill.id" + a.SKID + ":first")),
        b.find(".level .current, .level .max").text(a.level),
        b.find(".spcost").text(a.spcost),
        b.removeClass("active passive disabled"),
        b.addClass(a.level ? (a.type ? "active" : "passive") : "disabled"),
        a.upgradable && na
          ? b.find(".levelup").show()
          : b.find(".levelup").hide());
    };
    U.setSkillCDById = function (a, b) {
      (a = c(a)) &&
        a.level &&
        a.type &&
        ((a.startTickCD = Date.now()), (a.DelayTM = b));
    };
    U.useSkillID = function (a, b) {
      (a = c(a)) && a.level && b && a.type && U.useSkill(a, b);
    };
    U.useSkill = (function () {
      var a = 0;
      return function (b, c) {
        var d = Date.now();
        if (!(200 > d - a)) {
          a = d;
          if (b.type & ea.TYPE.SELF) {
            if (I.Entity.cast.isCasting()) return;
            this.onUseSkill(b.SKID, c);
          }
          b.type & ea.TYPE.TARGET &&
            (ea.append(),
            (b.useLevel = c),
            ea.set(b, b.type),
            (ea.onUseSkillToId = U.onUseSkill));
        }
      };
    })();
    U.setPoints = function (a) {
      var b, c;
      b = !na === !a;
      ga = na = a;
      this.updateSkpoints();
      if (!b)
        for (c = U.list.length, b = 0; b < c; ++b)
          U.list[b].upgradable && a
            ? this.ui.find(".skill.id" + U.list[b].SKID + " .levelup").show()
            : this.ui.find(".skill.id" + U.list[b].SKID + " .levelup").hide();
    };
    U.updateSkpoints = function () {
      na == ga
        ? this.ui.find(".skpoints_count").text(na)
        : this.ui
            .find(".skpoints_count")
            .html(
              '\x3cspan class\x3d"tempPoints"\x3e' + ga + "\x3c/span\x3e/" + na,
            );
    };
    U.onLevelUp = function () {
      oa.appendTo("body");
    };
    U.getList = function () {
      return U.list;
    };
    U.onConfigUpdate = function () {};
    U.onUseSkill = function () {};
    U.onIncreaseSkill = function () {};
    U.onUpdateSkill = function () {};
    U.getSkillById = c;
    return R.addComponent(U);
  },
);
