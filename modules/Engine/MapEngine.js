define(
  "Engine/MapEngine",
  "require Utils/jquery DB/DBManager DB/Status/StatusState DB/Effects/EffectConst Audio/SoundManager Audio/BGM Core/Events Core/Configs Engine/SessionStorage Network/NetworkManager Network/PacketStructure Renderer/Renderer Renderer/Camera Renderer/MapRenderer Renderer/EntityManager Renderer/Entity/Entity Renderer/EffectManager Renderer/Map/Altitude Renderer/CartObject Renderer/FalconObject Renderer/WolfObject Controls/MapControl Controls/MouseEventHandler Controls/KeyEventHandler Controls/BattleMode Preferences/Controls Preferences/ShortCutControls UI/UIManager UI/Background UI/Components/Escape/Escape UI/Components/ChatBox/ChatBox UI/Components/MiniMap/MiniMap UI/Components/BasicInfo/BasicInfo UI/Components/WinStats/WinStats UI/Components/Inventory/Inventory UI/Components/Mail/Mail UI/Components/Mail/Rodex UI/Components/Mail/RodexSend UI/Components/Shop/CashShop UI/Components/OnPushCart/OnPushCart UI/Components/ShortCut/ShortCut UI/Components/Equipment/Equipment UI/Components/StatusIcons/StatusIcons UI/Components/ChatRoomCreate/ChatRoomCreate UI/Components/Emoticons/Emoticons UI/Components/RankFont/RankFont UI/Components/SkillList/SkillList UI/Components/PartyFriends/PartyFriends UI/Components/Quest/Quest UI/Components/Achievement/Achievement UI/Components/PartyBooking/PartyBooking UI/Components/PartyBookingReg/PartyBookingReg UI/Components/Guild/Guild UI/Components/NpcBox/NpcBox UI/Components/NpcMenu/NpcMenu UI/Components/Announce/Announce UI/Components/InputBox/InputBox UI/Components/vbk/vbk UI/Components/Intro/Particle UI/Components/ItemObtain/ItemObtain UI/Components/Attendance/Attendance UI/Components/CardConnection/CardConnection2 UI/Components/miniQuest/miniQuest UI/Components/WorldMap/WorldMap ./MapEngine/Main ./MapEngine/NPC ./MapEngine/Entity ./MapEngine/Item ./MapEngine/PrivateMessage ./MapEngine/Group ./MapEngine/Guild ./MapEngine/Skill ./MapEngine/ChatRoom ./MapEngine/Quest ./MapEngine/Pet ./MapEngine/Mercenary ./MapEngine/Homunc ./MapEngine/Store ./MapEngine/Mail ./MapEngine/Trade ./MapEngine/Friends ./MapEngine/Achievement Engine/GameEngine Engine/GameEngine Engine/CharEngine".split(
    " ",
  ),
  function (a) {
    function b(a) {
      T.startTime = a.time;
    }
    function c(a) {
      T.pvpon = 0 < a.type ? !0 : !1;
      T.pvpon
        ? (Fa.append(), (ia.noshift = !0))
        : (Fa.remove(), (ia.noshift = !1));
    }
    function d(a) {
      Fa.updateCount(a);
    }
    function e(a) {
      T.Character.GID = a.AID;
    }
    function m(a) {
      T.Entity = new ma(T.Character);
      T.Entity.onWalkEnd = J;
      "sex" in a && 2 > a.sex && (T.Entity.sex = a.sex);
      rolename = T.Character.name;
      T.petId = 0;
      T.hasParty = !1;
      T.isPartyLeader = !1;
      T.hasGuild = !1;
      T.guildRight = 0;
      T.startTime = a.startTime;
      sa.update("blvl", T.Character.level);
      sa.update("jlvl", T.Character.joblevel);
      sa.update("zeny", T.Character.money);
      sa.update("name", T.Character.name);
      sa.update("job", T.Character.job);
      h({ xPos: a.PosDir[0], yPos: a.PosDir[1], mapName: nb });
    }
    function h(a) {
      G(window).off("keydown.map");
      G("#header").hide();
      ja.empty();
      Va.remove();
      Oa.remove();
      Za.remove();
      Qa.remove();
      ka.remove();
      ra.remove();
      Ha.reReady = 1;
      T.hasAttackTarget = null;
      T.Entity.cart && oa.remove(T.Entity.GID);
      T.Entity.falcon && ha.remove(T.Entity.GID);
      T.Entity.wolf && Z.remove(T.Entity.GID);
      pa.onLoad = function () {
        G(window).on("keydown.map", function (a) {
          var b;
          if (
            (b =
              a.which ===
              (S.situp.Custom_settings
                ? S.situp.Custom_settings
                : S.situp.init))
          )
            b =
              (S.situp.Custom_settings ? S.situp.Custom_alt : S.situp.alt) ==
              qa.ALT;
          b &&
            (b =
              (S.situp.Custom_settings ? S.situp.Custom_ctrl : S.situp.ctrl) ==
              qa.CTRL);
          b &&
            (b =
              (S.situp.Custom_settings
                ? S.situp.Custom_shift
                : S.situp.shift) == qa.SHIFT);
          if (b)
            return (
              (b = new da.CZ.REQUEST_ACT()),
              (b.action = T.Entity.action === T.Entity.ACTION.SIT ? 3 : 2),
              W.sendPacket(b),
              a.stopImmediatePropagation(),
              !1
            );
        });
        G("html").addClass("gray");
        ia.autoattack = !1;
        ia.autofollow = !1;
        ia.autopick = !1;
        ia.autoeat = !1;
        ia.onlyattack = 0;
        ia.talk = !1;
        ia.writemail = !1;
        T.pvpon = !1;
        ia.noshift = !1;
        T.Entity.set({ PosDir: [a.xPos, a.yPos, 0], GID: T.Character.GID });
        fa.add(T.Entity);
        if (
          !(
            T.Entity.effectState &
            (K.EffectState.INVISIBLE |
              K.EffectState.HIDE |
              K.EffectState.CLOAK |
              K.EffectState.CHASEWALK)
          )
        ) {
          var b = { ownerAID: T.Entity.GID, position: T.Entity.position };
          b.effectId = P.EF_ENTRY2;
          na.spam(b);
          if (99 == T.Character.level || 200 == T.Character.level)
            ((b = {
              effectId: P.EF_LEVEL99_3,
              ownerAID: T.Entity.GID,
              position: T.Entity.position,
            }),
              na.spam(b));
          T.Entity.falcon && ha.add(T.Entity);
          T.Entity.wolf && Z.add(T.Entity);
          T.Entity.effectState & K.EffectState.RUWACH &&
            na.spam(33, 1, T.Entity.GID);
          T.Entity.effectState & K.EffectState.SIGHT &&
            na.spam(22, 1, T.Entity.GID);
        }
        ca.setTarget(T.Entity);
        ca.init();
        w.init();
        va.append();
        va.setMap(pa.currentMap);
        aa.append();
        sa.append();
        V.append();
        ja.append();
        Aa.append();
        la.append();
        xa.append();
        wa.append();
        Ba.append();
        Da.append();
        Ea.append();
        ya.append();
        Ga.append();
        Pa.append();
        Ca.append();
        cb.append();
        Ja.append();
        za.append();
        Ha.append();
        ka.append();
        ua.append();
        mb.append();
        sb.append();
        La.append();
        W.sendPacket(new da.CZ.NOTIFY_ACTORINIT());
        3 == ea.get("ClientVer") &&
          0 == Ha.ready &&
          W.sendPacket(new da.CZ.NOTIFY_LOADINFO());
        Ha.reReady = 0;
        Na.ready = 1;
        Ha.noMapsame &&
          ((Ha.noMapsame = 0), Na.setMapname(H.getMapName(pa.currentMap)));
      };
      pa.currentMap !== a.mapName && (Ha.noMapsame = 1);
      pa.setMap(a.mapName);
    }
    function r(a) {
      G(window).off("keydown.map");
      $a.init(a.addr.ip, a.addr.port, a.mapName);
    }
    function q() {
      var b = new da.CZ.REQUEST_QUIT();
      W.sendPacket(b);
      Y.removeComponents();
      W.close();
      U.stop();
      pa.free();
      M.stop();
      R.stop();
      ba.remove(function () {
        window.close();
        a("Engine/GameEngine").init();
      });
    }
    function k(a) {
      aa.addText(H.getMessage(502), aa.TYPE.ERROR);
    }
    function g() {
      Y.removeComponents();
      W.close();
      U.stop();
      pa.free();
      M.stop();
      R.stop();
      ba.remove(function () {
        window.close();
        a("Engine/GameEngine").init();
      });
    }
    function t() {
      for (var a in ja.list)
        if (7621 == ja.list[a].ITID) {
          V.ui.find(".resurection").show();
          return;
        }
      V.ui.find(".resurection").hide();
    }
    function l() {
      if (1 == ia.writemail) aa.addText("\u5199\u4fe1\u4e2d", aa.TYPE.ERROR);
      else if (sessionStorage.getItem("offline"))
        aa.addText("\u79bb\u7ebf\u72b6\u6001\u4e2d", aa.TYPE.ERROR);
      else {
        var a = new da.CZ.WHISPER();
        a.receiver = "NPC:backhome";
        a.msg = "0";
        W.sendPacket(a);
      }
    }
    function f() {
      if (1 == ia.writemail) aa.addText("\u5199\u4fe1\u4e2d", aa.TYPE.ERROR);
      else if (sessionStorage.getItem("offline"))
        aa.addText("\u5df2\u5f00\u542f\u79bb\u7ebf\u72b6\u6001", aa.TYPE.ERROR);
      else {
        var a = new da.CZ.WHISPER();
        a.receiver = "NPC:setoffline";
        a.msg = "0";
        W.sendPacket(a);
        V.ui.hide();
      }
    }
    function n() {
      if (1 == ia.writemail) aa.addText("\u5199\u4fe1\u4e2d", aa.TYPE.ERROR);
      else if (sessionStorage.getItem("offline"))
        aa.addText("\u79bb\u7ebf\u72b6\u6001\u4e2d", aa.TYPE.ERROR);
      else {
        var a = new da.CZ.RESTART();
        a.type = 1;
        W.sendPacket(a);
      }
    }
    function p() {
      var a = new da.CZ.RESTART();
      a.type = 0;
      W.sendPacket(a);
    }
    function u() {
      if (1 != ia.writemail) {
        var a = new da.CZ.STANDING_RESURRECTION();
        W.sendPacket(a);
      }
    }
    function v(b) {
      b.type
        ? ((b = document.getElementById("blind")) &&
            document.body.removeChild(b),
          (T.Character = null),
          (T.moveAction = null),
          T.Entity.cart && (oa.remove(T.Entity.GID), (T.Entity.cart = !1)),
          T.Entity.falcon && (ha.remove(T.Entity.GID), (T.Entity.falcon = !1)),
          T.Entity.wolf && (Z.remove(T.Entity.GID), (T.Entity.wolf = !1)),
          Ja.clean(),
          Na.clean(),
          Ca.clean(),
          ya.clean(),
          wa.clean(),
          aa.clean(),
          Ba.clean(),
          Aa.clean(),
          Ga.clean(),
          pa.free(),
          U.stop(),
          va.clearWalk(),
          za.clearWalk(),
          Ca.clearWalk(),
          a("Engine/CharEngine").reload())
        : aa.addText(H.getMessage(502), aa.TYPE.ERROR);
    }
    function A(a) {
      switch (a.result) {
        case 0:
          T.moveAction = null;
          Ca.clean();
          wa.clean();
          aa.clean();
          Ba.clean();
          Aa.clean();
          Ga.clean();
          U.stop();
          va.clearWalk();
          za.clearWalk();
          Ca.clearWalk();
          g();
          break;
        case 1:
          aa.addText(H.getMessage(502), aa.TYPE.ERROR);
      }
    }
    function D(a, b, c) {
      var d = "%" === b[0] || qa.CTRL,
        e = "$" === b[0] || qa.ALT;
      b = b.replace(/^(\$|\%)/, "");
      a.length
        ? ((c = new da.CZ.WHISPER()), (c.receiver = a), (c.msg = b))
        : (d && (c = (c & ~aa.TYPE.PARTY) | (~c & aa.TYPE.PARTY)),
          e && (c = (c & ~aa.TYPE.GUILD) | (~c & aa.TYPE.GUILD)),
          c & aa.TYPE.WORLD
            ? ((c = new da.CZ.WHISPER()), (c.receiver = "#global"), (c.msg = b))
            : ((c =
                c & aa.TYPE.PARTY
                  ? new da.CZ.REQUEST_CHAT_PARTY()
                  : c & aa.TYPE.GUILD
                    ? new da.CZ.GUILD_CHAT()
                    : new da.CZ.REQUEST_CHAT()),
              (c.msg = T.Entity.display.name + " : " + b)));
      W.sendPacket(c);
    }
    function B() {
      var a = new da.CZ.REQ_CARTOFF();
      W.sendPacket(a);
    }
    function O() {
      Q.clearTimeout(Wa);
      if (T.Entity.action === T.Entity.ACTION.SIT) {
        T.Entity.lookTo(ta.world.x, ta.world.y);
        var a = new da.CZ.CHANGE_DIRECTION();
        a.headDir = T.Entity.headDir;
        a.dir = T.Entity.direction;
        W.sendPacket(a);
      } else y();
    }
    function C() {
      va.clearWalk();
      Q.clearTimeout(Wa);
    }
    function y() {
      if (!(hb + 450 > U.tick || T.Entity.canmove > U.tick)) {
        var a =
          Math.round(T.Entity.position[0]) === ta.world.x &&
          Math.round(T.Entity.position[1]) === ta.world.y;
        if (-1 < ta.world.x && -1 < ta.world.y && !a) {
          var a = new da.CZ.REQUEST_MOVE(),
            b;
          a: {
            b = ta.world.x;
            var c = ta.world.y,
              d = a.dest,
              e,
              f,
              g,
              h = T.Entity.position[0] < b ? -1 : 1,
              k = T.Entity.position[1] < c ? -1 : 1;
            for (g = 0; 1 >= g; ++g)
              for (e = -g; e <= g; ++e)
                for (f = -g; f <= g; ++f)
                  if (z(b + e * h, c + f * k)) {
                    d[0] = b + e * h;
                    d[1] = c + f * k;
                    b = !0;
                    break a;
                  }
            b = !1;
          }
          b || ((a.dest[0] = ta.world.x), (a.dest[1] = ta.world.y));
          W.sendPacket(a);
        }
        Q.clearTimeout(Wa);
        Wa = Q.setTimeout(y, 500);
        hb = +U.tick;
      }
    }
    function z(a, b) {
      if (!(ga.getCellType(a, b) & ga.TYPE.WALKABLE)) return !1;
      var c = !0;
      fa.forEach(function (d) {
        return Math.round(d.position[0]) === a &&
          Math.round(d.position[1]) === b
          ? (c = !1)
          : !0;
      });
      return c;
    }
    function J() {
      T.moveAction &&
        Q.setTimeout(function () {
          T.moveAction &&
            (W.sendPacket(T.moveAction),
            null == fa.getFocusEntity() &&
              W.sendPacket(new da.CZ.CANCEL_LOCKON()),
            (T.moveAction = null));
        }, 50);
    }
    function I(a, b) {
      var c = new da.CZ.STATUS_CHANGE();
      c.statusID = a;
      c.changeAmount = b;
      W.sendPacket(c);
    }
    function L(a, b) {
      if (b) {
        var c = new da.CZ.ITEM_THROW();
        c.Index = a;
        c.count = b;
        W.sendPacket(c);
      }
    }
    function x(a) {
      var b = new da.CZ.USE_ITEM();
      b.index = a;
      b.AID = T.Entity.GID;
      W.sendPacket(b);
    }
    function N(a, b) {
      var c = new da.CZ.REQ_WEAR_EQUIP();
      c.index = a;
      c.wearLocation = b;
      W.sendPacket(c);
    }
    function E(a) {
      var b = new da.CZ.REQ_TAKEOFF_EQUIP();
      b.index = a;
      W.sendPacket(b);
    }
    function F(a, b) {
      var c = new da.CZ.CONFIG();
      c.Config = a;
      c.Value = b;
      W.sendPacket(c);
    }
    var G = a("Utils/jquery"),
      H = a("DB/DBManager"),
      K = a("DB/Status/StatusState"),
      P = a("DB/Effects/EffectConst"),
      M = a("Audio/SoundManager"),
      R = a("Audio/BGM"),
      Q = a("Core/Events"),
      ea = a("Core/Configs"),
      T = a("Engine/SessionStorage"),
      W = a("Network/NetworkManager"),
      da = a("Network/PacketStructure"),
      U = a("Renderer/Renderer"),
      ca = a("Renderer/Camera"),
      pa = a("Renderer/MapRenderer"),
      fa = a("Renderer/EntityManager"),
      ma = a("Renderer/Entity/Entity"),
      na = a("Renderer/EffectManager"),
      ga = a("Renderer/Map/Altitude"),
      oa = a("Renderer/CartObject"),
      ha = a("Renderer/FalconObject"),
      Z = a("Renderer/WolfObject"),
      X = a("Controls/MapControl"),
      ta = a("Controls/MouseEventHandler"),
      qa = a("Controls/KeyEventHandler"),
      w = a("Controls/BattleMode"),
      ia = a("Preferences/Controls"),
      S = a("Preferences/ShortCutControls"),
      Y = a("UI/UIManager"),
      ba = a("UI/Background"),
      V = a("UI/Components/Escape/Escape"),
      aa = a("UI/Components/ChatBox/ChatBox"),
      va = a("UI/Components/MiniMap/MiniMap"),
      sa = a("UI/Components/BasicInfo/BasicInfo"),
      la = a("UI/Components/WinStats/WinStats"),
      ja = a("UI/Components/Inventory/Inventory");
    a("UI/Components/Mail/Mail");
    var ka = a("UI/Components/Mail/Rodex"),
      ra = a("UI/Components/Mail/RodexSend"),
      ua = a("UI/Components/Shop/CashShop"),
      Aa = a("UI/Components/OnPushCart/OnPushCart"),
      Ba = a("UI/Components/ShortCut/ShortCut"),
      xa = a("UI/Components/Equipment/Equipment"),
      wa = a("UI/Components/StatusIcons/StatusIcons"),
      Da = a("UI/Components/ChatRoomCreate/ChatRoomCreate"),
      Ea = a("UI/Components/Emoticons/Emoticons"),
      Fa = a("UI/Components/RankFont/RankFont"),
      ya = a("UI/Components/SkillList/SkillList"),
      Ga = a("UI/Components/PartyFriends/PartyFriends"),
      Ca = a("UI/Components/Quest/Quest"),
      Ja = a("UI/Components/Achievement/Achievement"),
      La = a("UI/Components/PartyBooking/PartyBooking"),
      Ka = a("UI/Components/PartyBookingReg/PartyBookingReg"),
      Pa = a("UI/Components/Guild/Guild"),
      za = a("UI/Components/WorldMap/WorldMap"),
      Oa = a("UI/Components/NpcBox/NpcBox"),
      Za = a("UI/Components/NpcMenu/NpcMenu"),
      Va = a("UI/Components/Announce/Announce"),
      Qa = a("UI/Components/InputBox/InputBox"),
      Ha = a("UI/Components/vbk/vbk"),
      fb = a("UI/Components/Intro/Particle"),
      Na = a("UI/Components/ItemObtain/ItemObtain"),
      mb = a("UI/Components/Attendance/Attendance"),
      sb = a("UI/Components/CardConnection/CardConnection2"),
      cb = a("UI/Components/miniQuest/miniQuest"),
      nb = "",
      gb = !1,
      $a = {
        init: function (Q, w, y) {
          fb.stop();
          nb = y;
          W.connect(
            W.utils.longToIP(Q),
            w,
            function (a) {
              pa.currentMap = "";
              if (a) {
                T.Port = w;
                aid = T.AID;
                gid = T.GID;
                a = new da.CZ.ENTER();
                a.AID = T.AID;
                a.GID = T.GID;
                a.AuthCode = T.AuthCode;
                a.clientTime = Date.now();
                a.Sex = T.Sex;
                W.sendPacket(a);
                W.read(function (a) {
                  4 === a.length && (T.Character.GID = a.readLong());
                });
                var b = new da.CZ.REQUEST_TIME(),
                  c = Date.now();
                W.setPing(function () {
                  b.clientTime = Date.now() - c;
                  W.sendPacket(b);
                });
              } else Y.showErrorBox(H.getMessage(1));
            },
            !0,
          );
          gb ||
            ((gb = !0),
            X.init(),
            (X.onRequestWalk = O),
            (X.onRequestStopWalk = C),
            (X.onRequestDropItem = L),
            W.hookPacket(da.ZC.AID, e),
            W.hookPacket(da.ZC.ACCEPT_ENTER, m),
            W.hookPacket(da.ZC.ACCEPT_ENTER2, m),
            W.hookPacket(da.ZC.ACCEPT_ENTER3, m),
            W.hookPacket(da.ZC.NPCACK_MAPMOVE, h),
            W.hookPacket(da.ZC.NPCACK_SERVERMOVE, r),
            W.hookPacket(da.ZC.ACCEPT_QUIT, g),
            W.hookPacket(da.ZC.REFUSE_QUIT, k),
            W.hookPacket(da.ZC.RESTART_ACK, v),
            W.hookPacket(da.ZC.ACK_REQ_DISCONNECT, A),
            W.hookPacket(da.ZC.NOTIFY_TIME, b),
            W.hookPacket(da.ZC.NOTIFY_MAPPROPERTY2, c),
            W.hookPacket(da.ZC.NOTIFY_RANKING, d),
            a("./MapEngine/Main").call(),
            a("./MapEngine/NPC").call(),
            a("./MapEngine/Entity").call(),
            a("./MapEngine/Item").call(),
            a("./MapEngine/PrivateMessage").call(),
            a("./MapEngine/Group").init(),
            a("./MapEngine/Guild").init(),
            a("./MapEngine/Skill").call(),
            a("./MapEngine/ChatRoom").call(),
            a("./MapEngine/Quest").call(),
            a("./MapEngine/Mail").call(),
            a("./MapEngine/Pet").call(),
            a("./MapEngine/Mercenary").call(),
            a("./MapEngine/Homunc").call(),
            a("./MapEngine/Store").call(),
            a("./MapEngine/Trade").call(),
            a("./MapEngine/Friends").init(),
            a("./MapEngine/Achievement").call(),
            va.prepare(),
            V.prepare(),
            ja.prepare(),
            Aa.prepare(),
            la.prepare(),
            xa.prepare(),
            Ba.prepare(),
            Da.prepare(),
            Ea.prepare(),
            Fa.prepare(),
            ya.prepare(),
            Ga.prepare(),
            wa.prepare(),
            sa.prepare(),
            aa.prepare(),
            Pa.prepare(),
            za.prepare(),
            Ca.prepare(),
            cb.prepare(),
            Ha.prepare(),
            Na.prepare(),
            La.prepare(),
            Ka.prepare(),
            (la.onRequestUpdate = I),
            (xa.onUnEquip = E),
            (xa.onConfigUpdate = F),
            (xa.onEquipItem = N),
            (xa.onRemoveOption = B),
            (ja.onUseItem = x),
            (ja.onEquipItem = N),
            (V.onExitRequest = q),
            (V.onCharSelectionRequest = n),
            (V.onReturnSavePointRequest = p),
            (V.onResurectionRequest = u),
            (V.onBackhomeRequest = l),
            (V.onSetofflineRequest = f),
            (V.onCheakResurection = t),
            (aa.onRequestTalk = D));
        },
      },
      Wa = null,
      hb = 0;
    return $a;
  },
);
