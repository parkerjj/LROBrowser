define(
  "Engine/MapEngine/Guild",
  "require DB/DBManager Utils/Inflate Utils/Texture Utils/BinaryWriter Engine/SessionStorage Network/NetworkManager Network/PacketStructure Renderer/EntityManager UI/Components/ChatBox/ChatBox UI/Components/MiniMap/MiniMap UI/Components/Guild/Guild UI/UIManager".split(
    " ",
  ),
  function (a) {
    function b(a) {
      Q.setSkills(a.skillList);
      Q.setSkillsPoints(a.skillPoint);
    }
    function c(a) {
      M.addText(a.msg, M.TYPE.GUILD);
    }
    function d(a) {
      0 > a.xPos || 0 > a.yPos
        ? R.removeGuildMemberMark(a.AID)
        : R.addGuildMemberMark(a.AID, a.xPos, a.yPos);
    }
    function e(a) {
      Q.setGuildInformations(a);
    }
    function m(a) {
      T.guild_id = a.GDID;
      Q.changeGuildInfo(a);
    }
    function h(a) {
      Q.setAccess(a.guildMemuFlag);
    }
    function r(a) {
      T.guild_id = a.GDID;
      G.hasGuild = !0;
      G.guildRight = a.right;
      G.isGuildMaster = !!a.isMaster;
      G.Entity.GUID = a.GDID;
      G.Entity.GEmblemVer = a.emblemVersion;
    }
    function q(a) {
      Q.setRelations(a.relatedGuildList);
    }
    function k(a) {
      Q.setMembers(a.memberInfo);
    }
    function g(a) {
      var b = !1;
      a instanceof K.ZC.POSITION_INFO
        ? ((a = a.memberInfo), (b = !0))
        : (a = a.memberList);
      Q.setPositions(a, b);
    }
    function t(a) {
      Q.setPositionsName(a.memberList);
    }
    function l(a) {
      Q.setMember(a.Info);
    }
    function f(a) {
      Q.updateMemberPosition(a.AID, a.GID, a.positionID);
    }
    function n(a) {
      M.addText("[ " + a.subject + " ]", M.TYPE.GUILD, "#FFFF63");
      M.addText("[ " + a.notice + " ]", M.TYPE.GUILD, "#FFFF63");
      Q.setNotice(a.subject, a.notice);
    }
    function p(a) {
      Q.setExpelList(a.banList);
    }
    function u(a) {
      switch (a.result) {
        case 0:
          G.hasGuild = !0;
          M.addText(x.getMessage(374), M.TYPE.BLUE);
          Q.show();
          break;
        case 1:
          M.addText(x.getMessage(375), M.TYPE.ERROR);
          break;
        case 2:
          M.addText(x.getMessage(376), M.TYPE.ERROR);
          break;
        case 3:
          M.addText(x.getMessage(405), M.TYPE.ERROR);
      }
    }
    function v(a) {
      switch (a.reason) {
        case 0:
          Q.hide();
          G.hasGuild = !1;
          M.addText(x.getMessage(400), M.TYPE.BLUE);
          break;
        case 1:
          M.addText(x.getMessage(401), M.TYPE.ERROR);
          break;
        case 2:
          M.addText(x.getMessage(402), M.TYPE.ERROR);
      }
    }
    function A(a) {
      function b(a) {
        return function () {
          var b = new K.CZ.JOIN_GUILD();
          b.GDID = c;
          b.answer = a;
          H.sendPacket(b);
        };
      }
      var c = a.GDID;
      ea.showPromptBox(
        "(" + a.guildName + ") " + x.getMessage(377),
        "ok",
        "cancel",
        b(1),
        b(0),
      );
    }
    function D(a) {
      switch (a.answer) {
        case 0:
          M.addText(x.getMessage(378), M.TYPE.ERROR);
          break;
        case 1:
          M.addText(x.getMessage(379), M.TYPE.ERROR);
          break;
        case 2:
          M.addText(x.getMessage(380), M.TYPE.BLUE);
          break;
        case 3:
          M.addText(x.getMessage(381), M.TYPE.ERROR);
      }
    }
    function B(a) {
      Q.updateMemberStatus(a);
    }
    function O(a) {
      if (G.GID == a.charID || a.charName === G.Entity.display.name)
        (Q.hide(),
          (G.hasGuild = !1),
          (G.isGuildMaster = !1),
          (G.guildRight = 0),
          (G.Entity.GUID = 0));
    }
    function C(a) {
      if (G.GID == a.charID || a.charName === G.Entity.display.name)
        (Q.hide(),
          (G.hasGuild = !1),
          (G.isGuildMaster = !1),
          (G.guildRight = 0),
          (G.Entity.GUID = 0));
    }
    function y(a) {
      Q.removeRelation(a.OpponentGDID, a.Relation);
    }
    function z(a) {
      Q.addRelation(a.Info);
    }
    function J(a) {
      function b(a) {
        return function () {
          var b = new K.CZ.ALLY_GUILD();
          b.otherAID = c;
          b.answer = a;
          H.sendPacket(b);
        };
      }
      var c = a.otherAID;
      ea.showPromptBox(
        "(" + a.guildName + ") " + x.getMessage(393),
        "ok",
        "cancel",
        b(1),
        b(0),
      );
    }
    function I(a) {
      switch (a.answer) {
        case 0:
          M.addText(x.getMessage(394), M.TYPE.ERROR);
          break;
        case 1:
          M.addText(x.getMessage(395), M.TYPE.ERROR);
          break;
        case 2:
          M.addText(x.getMessage(396), M.TYPE.BLUE);
          break;
        case 3:
          M.addText(x.getMessage(397), M.TYPE.ERROR);
          break;
        case 4:
          M.addText(x.getMessage(398), M.TYPE.ERROR);
          break;
        case 5:
          M.addText(x.getMessage(1717), M.TYPE.ERROR);
      }
    }
    function L(a) {
      switch (a.result) {
        case 0:
          M.addText(x.getMessage(495), M.TYPE.BLUE);
          break;
        case 1:
          M.addText(x.getMessage(496), M.TYPE.ERROR);
          break;
        case 2:
          M.addText(x.getMessage(497), M.TYPE.ERROR);
          break;
        case 3:
          M.addText(x.getMessage(1718), M.TYPE.ERROR);
      }
    }
    var x = a("DB/DBManager"),
      N = a("Utils/Inflate"),
      E = a("Utils/Texture"),
      F = a("Utils/BinaryWriter"),
      G = a("Engine/SessionStorage"),
      H = a("Network/NetworkManager"),
      K = a("Network/PacketStructure"),
      P = a("Renderer/EntityManager"),
      M = a("UI/Components/ChatBox/ChatBox"),
      R = a("UI/Components/MiniMap/MiniMap"),
      Q = a("UI/Components/Guild/Guild"),
      ea = a("UI/UIManager"),
      T = {},
      W = {};
    T.init = function () {
      H.hookPacket(K.ZC.GUILD_SKILLINFO, b);
      H.hookPacket(K.ZC.GUILD_CHAT, c);
      H.hookPacket(K.ZC.NOTIFY_POSITION_TO_GUILDM, d);
      H.hookPacket(K.ZC.GUILD_INFO, e);
      H.hookPacket(K.ZC.GUILD_INFO2, e);
      H.hookPacket(K.ZC.GUILD_INFO3, e);
      H.hookPacket(K.ZC.GUILD_INFO4, e);
      H.hookPacket(K.ZC.CHANGE_GUILD2, m);
      H.hookPacket(K.ZC.MYGUILD_BASIC_INFO, q);
      H.hookPacket(K.ZC.GUILD_EMBLEM_IMG, da);
      H.hookPacket(K.ZC.MEMBERMGR_INFO, k);
      H.hookPacket(K.ZC.MEMBERMGR_INFO2, k);
      H.hookPacket(K.ZC.PKT_MC_GUILDMEMBERLIST2, k);
      H.hookPacket(K.ZC.ACK_GUILD_MEMBER_INFO, l);
      H.hookPacket(K.ZC.POSITION_INFO, g);
      H.hookPacket(K.ZC.POSITION_ID_NAME_INFO, t);
      H.hookPacket(K.ZC.ACK_CHANGE_GUILD_POSITIONINFO, g);
      H.hookPacket(K.ZC.GUILD_NOTICE, n);
      H.hookPacket(K.ZC.ACK_REQ_CHANGE_MEMBERS, f);
      H.hookPacket(K.ZC.ACK_GUILD_MENUINTERFACE, h);
      H.hookPacket(K.ZC.RESULT_MAKE_GUILD, u);
      H.hookPacket(K.ZC.UPDATE_GDID, r);
      H.hookPacket(K.ZC.BAN_LIST, p);
      H.hookPacket(K.ZC.ACK_DISORGANIZE_GUILD_RESULT, v);
      H.hookPacket(K.ZC.REQ_JOIN_GUILD, A);
      H.hookPacket(K.ZC.ACK_REQ_JOIN_GUILD, D);
      H.hookPacket(K.ZC.UPDATE_CHARSTAT, B);
      H.hookPacket(K.ZC.UPDATE_CHARSTAT2, B);
      H.hookPacket(K.ZC.ACK_BAN_GUILD, O);
      H.hookPacket(K.ZC.ACK_BAN_GUILD_SSO, O);
      H.hookPacket(K.ZC.ACK_BAN_GUILD_SSO2, O);
      H.hookPacket(K.ZC.ACK_LEAVE_GUILD, C);
      H.hookPacket(K.ZC.ACK_LEAVE_GUILD2, C);
      H.hookPacket(K.ZC.DELETE_RELATED_GUILD, y);
      H.hookPacket(K.ZC.ADD_RELATED_GUILD, z);
      H.hookPacket(K.ZC.REQ_ALLY_GUILD, J);
      H.hookPacket(K.ZC.ACK_REQ_ALLY_GUILD, I);
      H.hookPacket(K.ZC.ACK_REQ_HOSTILE_GUILD, L);
      Q.onGuildInfoRequest = T.requestInfo;
      Q.onPositionUpdateRequest = T.requestPositionUpdate;
      Q.onNoticeUpdateRequest = T.requestNoticeUpdate;
      Q.onRequestLeave = T.requestLeave;
      Q.onRequestMemberExpel = T.requestMemberExpel;
      Q.onRequestMemberInfo = T.requestMemberInfo;
      Q.onRequestDeleteRelation = T.requestDeleteRelatedGuild;
      Q.onRequestAccess = T.requestAccess;
      Q.onRequestGuildEmblem = T.requestGuildEmblem;
      Q.onSendEmblem = T.sendEmblem;
    };
    T.requestInfo = function (a) {
      if (!(4 < a)) {
        var b = new K.CZ.REQ_GUILD_MENU();
        b.Type = a;
        H.sendPacket(b);
      }
    };
    T.requestGuildEmblem = function (a, b, c) {
      var d;
      W[a] || (W[a] = { version: -1, image: new Image(), callback: [] });
      d = W[a];
      b <= d.version
        ? c(d.image)
        : ((b = new K.CZ.REQ_GUILD_EMBLEM_IMG()),
          (b.GDID = a),
          H.sendPacket(b),
          d.callback.push(c));
    };
    T.requestAccess = function () {
      H.sendPacket(new K.CZ.REQ_GUILD_MENUINTERFACE());
    };
    T.createGuild = function (a) {
      var b = new K.CZ.REQ_MAKE_GUILD();
      b.GID = G.GID;
      b.GName = a;
      H.sendPacket(b);
    };
    T.breakGuild = function (a) {
      var b = new K.CZ.REQ_DISORGANIZE_GUILD();
      b.key = a;
      H.sendPacket(b);
    };
    T.requestPositionUpdate = function (a) {
      var b = new K.CZ.REG_CHANGE_GUILD_POSITIONINFO();
      b.memberList = a;
      H.sendPacket(b);
    };
    T.requestNoticeUpdate = function (a, b) {
      var c = new K.CZ.GUILD_NOTICE();
      c.GDID = T.guild_id;
      c.subject = a;
      c.notice = b;
      H.sendPacket(c);
    };
    T.requestPlayerInvitation = function (a) {
      var b = new K.CZ.REQ_JOIN_GUILD();
      b.AID = a;
      b.MyAID = G.AID;
      b.MyGID = G.GID;
      H.sendPacket(b);
    };
    T.requestAlliance = function (a) {
      var b = new K.CZ.REQ_ALLY_GUILD();
      b.AID = a;
      b.MyAID = G.AID;
      b.MyGID = G.GID;
      H.sendPacket(b);
    };
    T.requestHostility = function (a) {
      var b = new K.CZ.REQ_HOSTILE_GUILD();
      b.AID = a;
      H.sendPacket(b);
    };
    T.requestLeave = function (a, b, c) {
      var d = new K.CZ.REQ_LEAVE_GUILD();
      d.GDID = T.guild_id;
      d.AID = a;
      d.GID = b;
      d.reasonDesc = c;
      H.sendPacket(d);
    };
    T.requestMemberExpel = function (a, b, c) {
      var d = new K.CZ.REQ_BAN_GUILD();
      d.GDID = T.guild_id;
      d.AID = a;
      d.GID = b;
      d.reasonDesc = c;
      H.sendPacket(d);
    };
    T.requestMemberInfo = function (a) {
      var b = new K.CZ.REQ_OPEN_MEMBER_INFO();
      b.AID = a;
      H.sendPacket(b);
    };
    T.requestDeleteRelatedGuild = function (a, b) {
      var c = new K.CZ.REQ_DELETE_RELATED_GUILD();
      c.OpponentGDID = a;
      c.Relation = b;
      H.sendPacket(c);
    };
    T.sendEmblem = (function () {
      function a(a) {
        for (var b = 0, c = a.length, d = 1, e = 0; b < c; b++)
          ((d = (d + a[b]) % 65521), (e = (e + d) % 65521));
        return (e << 16) + d;
      }
      return function (b) {
        var c = b.length,
          d = new F(7 + c + 4);
        d.writeUChar(120);
        d.writeUChar(1);
        d.writeUChar(1);
        d.writeUShort(c);
        d.writeUShort(~c & 65535);
        d.writeBuffer(b.buffer);
        d.view.setInt32(d.offset, a(b), !1);
        b = new K.CZ.REGISTER_GUILD_EMBLEM_IMG();
        b.img = d.buffer;
        H.sendPacket(b);
      };
    })();
    T.guild_id = -1;
    var da = (function () {
      var a = new Uint8Array(2048);
      return function (b) {
        var c, d, e;
        W[b.GDID] ||
          (W[b.GDID] = { version: -1, image: new Image(), callback: [] });
        d = new N(b.img).getBytes(a);
        d = URL.createObjectURL(
          new Blob([a.subarray(0, d).buffer], { type: "image/bmp" }),
        );
        c = W[b.GDID];
        e = new Image();
        e.onload = function () {
          c.image = this;
          for (b.GDID === T.guild_id && Q.setEmblem(this); c.callback.length;)
            c.callback.shift().call(null, this);
          P.forEach(function (a) {
            a.GUID === b.GDID &&
              ((a.display.emblem = e),
              a.display.update(
                a.objecttype === a.constructor.TYPE_MOB
                  ? "#ffc6c6"
                  : a.objecttype === a.constructor.TYPE_NPC
                    ? "#94bdf7"
                    : "white",
              ));
          });
        };
        c.version = b.emblemVersion;
        E.load(d, function () {
          e.src = this.toDataURL();
        });
      };
    })();
    return T;
  },
);
