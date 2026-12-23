define(
  "Engine/MapEngine/Skill",
  "require DB/DBManager DB/Skills/SkillConst DB/Effects/EffectConst Utils/jquery Utils/PathFinding Engine/SessionStorage Network/NetworkManager Renderer/Renderer Network/PacketStructure Renderer/EntityManager Renderer/EffectManager Renderer/Map/Altitude Renderer/Effects/LineEffect UI/UIManager UI/Components/ShortCut/ShortCut UI/Components/ChatBox/ChatBox UI/Components/SkillList/SkillList UI/Components/SkillTargetSelection/SkillTargetSelection UI/Components/ItemSelection/ItemSelection UI/Components/ItemMakeSure/ItemMakeSure UI/Components/Inventory/Inventory UI/Components/NpcMenu/NpcMenu UI/Components/WarpList/WarpList UI/Components/vbk/vbk".split(
    " ",
  ),
  function (a) {
    function b(a) {
      var b = [
        R.EF_ANGEL,
        R.EF_JOBLVUP,
        R.EF_REFINEFAIL,
        R.EF_REFINEOK,
        R.NONE,
        R.EF_PHARMACY_OK,
        R.EF_PHARMACY_FAIL,
        R.EF_ANGEL2,
        R.EF_JOBLVUP2,
        R.EF_ANGEL3,
      ];
      -1 < b[a.effectID] &&
        ca.spam({ effectId: b[a.effectID], ownerAID: a.AID });
    }
    function c(a) {
      ca.spam({ effectId: a.effectID, ownerAID: a.AID });
    }
    function d(a) {
      var b = U.get(a.AID);
      b && (b.skillId = a.SKID);
      b = Array(3);
      b[0] = a.xPos;
      b[1] = a.yPos;
      b[2] = pa.getCellHeight(a.xPos, a.yPos);
      ca.spamSkill(a.SKID, a.AID, b, null, a.AID);
    }
    function e(a) {
      if (!a.result) {
        var b = 0;
        if (a.NUM)
          switch (a.SKID) {
            default:
              b = 204;
              break;
            case M.NV_BASIC:
              b = 7 > a.NUM ? 159 + a.NUM : 7 == a.NUM ? 383 : 0;
              break;
            case M.AL_WARP:
              b = 214;
              break;
            case M.TF_STEAL:
              b = 205;
              break;
            case M.TF_POISON:
              b = 207;
          }
        else
          switch (a.cause) {
            case 1:
              b = 202;
              break;
            case 2:
              b = 203;
              break;
            case 3:
              b = 808;
              break;
            case 4:
              b = 219;
              break;
            case 5:
              b = 233;
              break;
            case 6:
              b = 239;
              break;
            case 7:
              b = 246;
              break;
            case 8:
              b = 247;
              break;
            case 9:
              b = 580;
              break;
            case 10:
              b = 285;
              break;
            case 83:
              b = 661;
          }
        b && oa.addText(P.getMessage(b), oa.TYPE.ERROR);
      }
    }
    function m(a) {
      ia.addskillOption(a.skillList, "autoskillid");
    }
    function h(a) {
      ia.addskillOption(a.skillList, "addiskillid", "\u8bf7\u9009\u62e9");
    }
    function r(a) {
      ia.addskillOption(a.skillList, "touchskillid", "\u8bf7\u9009\u62e9");
    }
    function q(a) {
      ia.addskillOption(a.skillList, "qoautoskillid");
    }
    function k(a) {
      ia.addskillOption2(a);
    }
    function g(a) {
      ha.updateSkills(a.skillList);
    }
    function t(a) {
      ha.updateSkill(a);
      ea.skillUpdate = !0;
    }
    function l(a) {
      na.setList(a.ShortCutKey);
    }
    function f(a) {
      switch (a.tab) {
        case 0:
          (na.clean(), na.setList(a.ShortCutKey));
      }
    }
    function n(a) {
      ha.setSkillCDById(a.SKID, a.DelayTM);
      na.addSkillCooldown(a.SKID, a.DelayTM);
    }
    function p(a) {
      ha.addSkill(a);
    }
    function u(a) {
      ha.useSkill(a.data, a.data.level);
    }
    function v(a) {
      a.ITIDList.length &&
        (X.append(),
        X.setList(a.ITIDList),
        X.setTitle(P.getMessage(521)),
        (X.onIndexSelected = function (a) {
          var b = new W.CZ.REQ_ITEMIDENTIFY();
          b.index = a;
          T.sendPacket(b);
        }));
    }
    function A(a) {
      a.itemList.length &&
        (X.append(),
        X.setList_p(a.itemList),
        X.setTitle("\u4fee\u7406\u88c5\u5907"),
        (X.onIndexSelected = function (a) {
          var b = new W.CZ.REQ_ITEMREPAIR();
          b.TargetItemInfo.index = a;
          T.sendPacket(b);
        }));
    }
    function D(a) {
      a.itemList.length
        ? (X.append(),
          X.setList_p(a.itemList),
          X.setTitle("\u7cbe\u70bc\u5217\u8868"),
          (X.onIndexSelected = function (a) {
            var b = new W.CZ.REQ_WEAPONREFINE();
            b.Index = a;
            T.sendPacket(b);
          }))
        : ma.showMessageBox(
            "\u6750\u6599\u6216\u6280\u80fd\u4e0d\u8db3\uff0c\u65e0\u6cd5\u7cbe\u70bc\u9053\u5177",
            "ok",
            null,
          );
    }
    function B(a) {
      var b = P.getItemInfo(a.ITID);
      if (b)
        switch (a.msg) {
          case 0:
            ea.Entity.dialog.set(
              b.identifiedDiSPlayName + " " + P.getMessage(498),
            );
            oa.addText(
              b.identifiedDiSPlayName + " " + P.getMessage(498),
              oa.TYPE.BLUE,
            );
            break;
          case 1:
            (ea.Entity.dialog.set(
              b.identifiedDiSPlayName + " " + P.getMessage(499),
            ),
              oa.addText(
                b.identifiedDiSPlayName + " " + P.getMessage(499),
                oa.TYPE.ERROR,
              ));
        }
    }
    function O(a) {
      a.arrowList.length &&
        (X.append(),
        X.setList_(a.arrowList),
        X.setTitle("\u5236\u4f5c\u5217\u8868"),
        (X.onIndexSelected = function (a) {
          var b = new W.CZ.REQ_MAKINGARROW();
          b.id = a;
          T.sendPacket(b);
        }));
    }
    function C(a) {
      if (!(0 > a.index))
        switch (a.result) {
          case 0:
            oa.addText(P.getMessage(491), oa.TYPE.BLUE);
            if ((a = qa.removeItem(a.index, 1)))
              ((a.IsIdentified = !0), (a.count = 1), qa.addItem(a));
            break;
          case 1:
            oa.addText(P.getMessage(492), oa.TYPE.ERROR);
        }
    }
    function y(a) {
      0 == a.info.length
        ? ma.showMessageBox(
            "\u9053\u5177\u6253\u9020\u5931\u8d25\u3002",
            "cancel",
            function () {
              var a = new W.CZ.REQMAKINGITEM();
              a.info.ITID = 0;
              a.info.material_ID = { 0: 0, 1: 0, 2: 0 };
              T.sendPacket(a);
            },
          )
        : (X.append(),
          X.setMakeList(a.info, !0),
          X.setTitle(P.getMessage(697)),
          (X.onIndexSelected = function (a) {
            if (1101 > a) {
              var b = new W.CZ.REQMAKINGITEM();
              b.info.ITID = a;
              b.info.material_ID = { 0: 0, 1: 0, 2: 0 };
              T.sendPacket(b);
            } else
              (ta.append(),
                ta.setMakems(a),
                (ta.index = a),
                (ta.onIndexSelected = function (a) {
                  var b = new W.CZ.REQMAKINGITEM();
                  b.info.ITID = a;
                  a = {
                    0: Number(ta.ui.find(".item:eq(0)").attr("data-id")) || 0,
                    1: Number(ta.ui.find(".item:eq(1)").attr("data-id")) || 0,
                    2: Number(ta.ui.find(".item:eq(2)").attr("data-id")) || 0,
                  };
                  b.info.material_ID = a;
                  T.sendPacket(b);
                }));
          }));
    }
    function z(a) {
      X.append();
      X.setSpiritList(a.Type);
      1 == a.Type
        ? X.setTitle("\u539f\u77f3\u5206\u89e3")
        : 2 == a.Type && X.setTitle("\u539f\u77f3\u5408\u6210");
      X.onIndexSelected = function (b) {
        var c = new W.CZ.ITEMLISTWIN_RES();
        c.Type = a.Type;
        -1 == b
          ? ((c.Action = 0), (c.MaterialList = []))
          : (b = qa.getItemById(b))
            ? ((c.Action = 1),
              (c.MaterialList = [{ id: b.index, count: b.count }]))
            : ((c.Action = 0), (c.MaterialList = []));
        T.sendPacket(c);
      };
    }
    function J(a) {
      1 == a.result && oa.addText(P.getMessage(428), oa.TYPE.ERROR);
    }
    function I(a) {
      a.SKID.length &&
        (X.append(),
        X.setList(a.SKID, !0),
        X.setTitle(P.getMessage(697)),
        (X.onIndexSelected = function (a) {
          if (0 <= a) {
            var b = new W.CZ.SELECTAUTOSPELL();
            b.SKID = a;
            T.sendPacket(b);
          }
        }));
    }
    function L(a) {
      a.SKID.length &&
        (X.append(),
        X.setList(a.SKID, !0),
        X.setTitle(P.getMessage(697)),
        (X.onIndexSelected = function (a) {
          var b = new W.CZ.SKILL_SELECT_RESPONSE();
          b.why = 0;
          b.SKID = 0 < a ? a : 0;
          T.sendPacket(b);
        }));
    }
    function x(a) {
      a.idList.length &&
        (X.append(),
        X.setMakeList2(a.idList, !0),
        X.setTitle("\u914d\u836f\u5217\u8868"),
        (X.onIndexSelected = function (b) {
          var c = new W.CZ.REQ_MAKINGITEM();
          c.mkType = a.type;
          c.id = b;
          T.sendPacket(c);
        }));
    }
    function N(a) {
      w.onSelectMenu = function (b, c) {
        w.remove();
        var d = new W.CZ.SELECT_WARPPOINT();
        d.SKID = b;
        d.mapName = a.mapName[c - 1] || "cancel";
        T.sendPacket(d);
      };
      w.onAppend = function () {
        var b,
          c,
          d = [];
        b = 0;
        for (c = a.mapName.length; b < c; ++b)
          d[b] = P.getMapName(a.mapName[b], a.mapName[b]);
        w.setMenu(d.join(":") + ":Cancel", a.SKID);
        w.ui.find(".title").text(P.getMessage(213));
      };
      w.append();
    }
    function E(a) {
      switch (a.type) {
        case 0:
          oa.addText(P.getMessage(500), oa.TYPE.ERROR);
          break;
        case 1:
          oa.addText(P.getMessage(501), oa.TYPE.ERROR);
      }
    }
    function F(a) {
      switch (a.errorCode) {
        case 0:
          oa.addText(P.getMessage(217), oa.TYPE.BLUE);
          break;
        case 1:
          oa.addText(P.getMessage(214), oa.TYPE.ERROR);
          break;
        case 2:
          oa.addText(P.getMessage(216), oa.TYPE.ERROR);
      }
    }
    function G(a) {
      pa.setCellType(a.xPos, a.yPos, a.type);
    }
    function H(a) {
      ca.remove(fa, a.myAID);
      for (var b = a.AID, c = 0; c < b.length; c++)
        0 < b[c] && ca.spam(2058, 1, a.myAID, b[c]);
    }
    function K(a) {
      var b = U.get(a.GID);
      if (a.enabled) {
        if (23 == a.hatEffectIDs[0] || 47 == a.hatEffectIDs[0])
          b._explosion = 1;
      } else if (23 == a.hatEffectIDs[0] || 47 == a.hatEffectIDs[0])
        b._explosion = 0;
    }
    var P = a("DB/DBManager"),
      M = a("DB/Skills/SkillConst"),
      R = a("DB/Effects/EffectConst");
    a("Utils/jquery");
    var Q = a("Utils/PathFinding"),
      ea = a("Engine/SessionStorage"),
      T = a("Network/NetworkManager"),
      W = a("Network/PacketStructure"),
      da = a("Renderer/Renderer"),
      U = a("Renderer/EntityManager"),
      ca = a("Renderer/EffectManager"),
      pa = a("Renderer/Map/Altitude"),
      fa = a("Renderer/Effects/LineEffect"),
      ma = a("UI/UIManager"),
      na = a("UI/Components/ShortCut/ShortCut"),
      ga = a("UI/Components/Guild/Guild"),
      oa = a("UI/Components/ChatBox/ChatBox"),
      ha = a("UI/Components/SkillList/SkillList"),
      Z = a("UI/Components/SkillTargetSelection/SkillTargetSelection"),
      X = a("UI/Components/ItemSelection/ItemSelection"),
      ta = a("UI/Components/ItemMakeSure/ItemMakeSure"),
      qa = a("UI/Components/Inventory/Inventory");
    a("UI/Components/NpcMenu/NpcMenu");
    var w = a("UI/Components/WarpList/WarpList"),
      ia = a("UI/Components/vbk/vbk");
    na.onChange = function (a, b, c, d) {
      var e = new W.CZ.SHORTCUT_KEY_CHANGE();
      e.Index = a;
      e.ShortCutKey.isSkill = b ? 1 : 0;
      e.ShortCutKey.ID = c;
      e.ShortCutKey.count = d;
      T.sendPacket(e);
    };
    ga.onRequestCHANGE_MEMBERPOS = function (a, b, c) {
      var d = new W.CZ.REQ_CHANGE_MEMBERPOS(),
        e = [];
      e.push({ AID: a, GID: b, positionID: c });
      d.memberInfo = e;
      T.sendPacket(d);
    };
    ga.onIncreaseSkill = function (a) {
      var b = new W.CZ.UPGRADE_SKILLLEVEL();
      b.SKID = a;
      T.sendPacket(b);
    };
    ha.onIncreaseSkill = function (a) {
      var b = new W.CZ.UPGRADE_SKILLLEVEL();
      b.SKID = a;
      T.sendPacket(b);
    };
    var S = 0;
    ga.onUseSkill = function (a, b, c) {
      if (!(da.tick < S + 70)) {
        S = da.tick;
        var d, e, f, g, h;
        d = ea.Entity;
        f = U.get(c) || d;
        e = ga.getSkillById(a);
        g = [];
        if (f != d || !e || 1 != e.type)
          if (
            ((e = e ? e.attackRange + 1 : d.attack_range),
            (h = Q.searchLong(
              d.position[0] | 0,
              d.position[1] | 0,
              f.position[0] | 0,
              f.position[1] | 0,
              e,
              g,
              pa.TYPE.WALKABLE,
            )))
          )
            ((e = new W.CZ.USE_SKILL()),
              (e.SKID = a),
              (e.selectedLevel = b),
              (e.targetID = c || ea.Entity.GID),
              2 > h ||
                f === d ||
                ((ea.moveAction = e),
                (e = new W.CZ.REQUEST_MOVE()),
                (e.dest[0] = g[2 * (h - 1) + 0]),
                (e.dest[1] = g[2 * (h - 1) + 1])),
              T.sendPacket(e));
      }
    };
    ha.onUseSkill = function (a, b, c) {
      if (!(da.tick < S + 70)) {
        S = da.tick;
        var d, e, f, g, h;
        d = ea.Entity;
        f = U.get(c) || d;
        e = ha.getSkillById(a);
        g = [];
        if (f != d || !e || 1 != e.type)
          if (
            ((e = e ? e.attackRange : d.attack_range),
            (h = Q.searchLong(
              d.position[0] | 0,
              d.position[1] | 0,
              f.position[0] | 0,
              f.position[1] | 0,
              e,
              g,
              pa.TYPE.WALKABLE,
            )))
          )
            ((e = new W.CZ.USE_SKILL()),
              (e.SKID = a),
              (e.selectedLevel = b),
              (e.targetID = c || ea.Entity.GID),
              2 > h ||
                f === d ||
                ((ea.moveAction = e),
                (e = new W.CZ.REQUEST_MOVE()),
                (e.dest[0] = g[2 * h + 0]),
                (e.dest[1] = g[2 * h + 1])),
              T.sendPacket(e));
      }
    };
    Z.onUseSkillToPos = function (a, b, c, d) {
      if (!(da.tick < S + 70)) {
        S = da.tick;
        var e, f, g, h;
        f = ea.Entity;
        e = f.position;
        h = ha.getSkillById(a);
        g = [];
        if (
          (f = Q.searchLong(
            e[0] | 0,
            e[1] | 0,
            c | 0,
            d | 0,
            h ? h.attackRange + 1 : f.attack_range,
            g,
            pa.TYPE.WALKABLE,
          ))
        )
          ((e = new W.CZ.USE_SKILL_TOGROUND()),
            (e.SKID = a),
            (e.selectedLevel = b),
            (e.xPos = c),
            (e.yPos = d),
            (ea.Entity.lastSKID = a),
            (ea.Entity.lastSkLvl = b),
            2 > f ||
              ((ea.moveAction = e),
              (e = new W.CZ.REQUEST_MOVE()),
              (e.dest[0] = g[2 * f + 0]),
              (e.dest[1] = g[2 * f + 1])),
            T.sendPacket(e));
      }
    };
    return function () {
      T.hookPacket(W.ZC.ATTACK_SKILLINFO_LIST, m);
      T.hookPacket(W.ZC.ADDIS_SKILLINFO_LIST, h);
      T.hookPacket(W.ZC.TOUCH_SKILLINFO_LIST, r);
      T.hookPacket(W.ZC.QOATTACK_SKILLINFO_LIST, q);
      T.hookPacket(W.ZC.SKILL_AUTOSHADOWSPELL, k);
      T.hookPacket(W.ZC.SKILLINFO_LIST, g);
      T.hookPacket(W.ZC.SKILLINFO_UPDATE, t);
      T.hookPacket(W.ZC.ADD_SKILL, p);
      T.hookPacket(W.ZC.ADD_SKILL2, p);
      T.hookPacket(W.ZC.SHORTCUT_KEY_LIST, l);
      T.hookPacket(W.ZC.SHORTCUT_KEY_LIST_V2, l);
      T.hookPacket(W.ZC.SHORTCUT_KEY_LIST_V3, l);
      T.hookPacket(W.ZC.HORTCUT_KEY_LIST, f);
      T.hookPacket(W.ZC.SKILL_POSTDELAY, n);
      T.hookPacket(W.ZC.ACK_TOUSESKILL, e);
      T.hookPacket(W.ZC.NOTIFY_EFFECT, b);
      T.hookPacket(W.ZC.NOTIFY_EFFECT2, c);
      T.hookPacket(W.ZC.NOTIFY_EFFECT3, c);
      T.hookPacket(W.ZC.NOTIFY_GROUNDSKILL, d);
      T.hookPacket(W.ZC.AUTORUN_SKILL, u);
      T.hookPacket(W.ZC.ITEMIDENTIFY_LIST, v);
      T.hookPacket(W.ZC.REPAIRITEMLIST, A);
      T.hookPacket(W.ZC.NOTIFY_WEAPONITEMLIST, D);
      T.hookPacket(W.ZC.ACK_WEAPONREFINE, B);
      T.hookPacket(W.ZC.ACK_ITEMIDENTIFY, C);
      T.hookPacket(W.ZC.MAKINGARROW_LIST, O);
      T.hookPacket(W.ZC.AUTOSPELLLIST, I);
      T.hookPacket(W.ZC.AUTOSPELLLIST2, I);
      T.hookPacket(W.ZC.SKILL_SELECT_REQUEST, L);
      T.hookPacket(W.ZC.WARPLIST, N);
      T.hookPacket(W.ZC.WARPLIST2, N);
      T.hookPacket(W.ZC.NOTIFY_MAPINFO, E);
      T.hookPacket(W.ZC.UPDATE_MAPINFO, G);
      T.hookPacket(W.ZC.ACK_REMEMBER_WARPPOINT, F);
      T.hookPacket(W.ZC.MAKABLEITEMLIST, y);
      T.hookPacket(W.ZC.ITEMLISTWIN_OPEN, z);
      T.hookPacket(W.ZC.ACK_REQMAKINGITEM, J);
      T.hookPacket(W.ZC.DEVOTIONLIST, H);
      T.hookPacket(W.ZC.HAT_EFFECT, K);
      T.hookPacket(W.ZC.MAKINGITEM_LIST, x);
    };
  },
);
