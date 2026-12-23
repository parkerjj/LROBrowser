define(
  "Engine/MapEngine/Entity",
  "require DB/DBManager DB/Skills/SkillConst DB/Skills/SkillInfo DB/Status/StatusConst DB/Status/StatusState DB/Mercenary/MercenaryTable DB/Emotions DB/Skills/SkillEffect DB/Skills/SkillAction DB/Items/TitleTable DB/Effects/EffectConst Renderer/CartObject Renderer/FalconObject Renderer/WolfObject DB/Pets/PetMessageConst Audio/SoundManager Core/Events Engine/MapEngine/Guild Engine/SessionStorage Network/NetworkManager Network/PacketStructure Network/PacketVerManager Preferences/Map Renderer/Map/Altitude Renderer/Renderer Renderer/EntityManager Renderer/Entity/Entity Renderer/EffectManager Renderer/Map/Effects Renderer/Effects/Damage Renderer/Effects/MagicTarget Renderer/Effects/LockOnTarget Renderer/Effects/MagicRing Renderer/Effects/StrEffect Renderer/Map/Effects UI/UIManager UI/Components/BasicInfo/BasicInfo UI/Components/ChatBox/ChatBox UI/Components/ChatRoom/ChatRoom UI/Components/Escape/Escape UI/Components/Inventory/Inventory UI/Components/MiniMap/MiniMap UI/Components/ShortCut/ShortCut UI/Components/StatusIcons/StatusIcons UI/Components/OnPushCart/OnPushCart UI/Components/ItemSelection/ItemSelection UI/Components/vbk/vbk UI/Components/ItemObtain/ItemObtain UI/Components/PartyBookingReg/PartyBookingReg".split(
    " ",
  ),
  function (a) {
    function b(a) {
      a.objecttype === ja.TYPE_MERC &&
        na[a.job] &&
        ((a.sex = na[a.job][0].sex),
        (a.head = na[a.job][0].head),
        (a.accessory = na[a.job][0].accessory),
        (a.accessory2 = na[a.job][0].accessory2),
        (a.accessory3 = na[a.job][0].accessory3),
        (a.weapon = na[a.job][0].weapon));
      var b = la.get(a.GID);
      if (b) {
        if ((b.set(a), 45 == a.job)) {
          var c = { ownerAID: b.GID, position: b.position };
          c.effectId = 20030715 > V.value ? X.EF_WARPZONE : X.EF_WARPZONE2;
          ka.spam(c);
        }
      } else {
        b = new ja();
        b.set(a);
        if (
          b.objecttype === ja.TYPE_PC &&
          !(
            b._effectState &
            (ma.EffectState.INVISIBLE |
              ma.EffectState.HIDE |
              ma.EffectState.CLOAK |
              ma.EffectState.CHASEWALK)
          )
        ) {
          if (
            a instanceof ba.ZC.NOTIFY_STANDENTRY ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY2 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY3 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY4 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY5 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY6 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY7 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY8 ||
            a instanceof ba.ZC.NOTIFY_STANDENTRY9
          )
            ((c = { ownerAID: b.GID, position: b.position }),
              (c.effectId = 20030715 > V.value ? X.EF_ENTRY : X.EF_ENTRY2),
              ka.spam(c));
          (99 == a.clevel || 200 == a.clevel) &&
            0 < a.head &&
            ((c = {
              effectId: X.EF_LEVEL99_3,
              ownerAID: b.GID,
              position: b.position,
            }),
            ka.spam(c));
        }
        b.objecttype === ja.TYPE_MOB &&
          ((c = b.display.name),
          c.includes("\u96c4\u58ee") ||
            c.includes("\u72e1\u733e") ||
            c.includes("\u83c1\u82f1") ||
            c.includes("\u8fc5\u6377") ||
            c.includes("\u6124\u6012")) &&
          ((c = { effectId: 2307, ownerAID: b.GID, position: b.position }),
          ka.spam(c));
        45 == a.job &&
          ((c = { ownerAID: b.GID, position: b.position }),
          (c.effectId = 20030715 > V.value ? X.EF_WARPZONE : X.EF_WARPZONE2),
          ka.spam(c));
        la.add(b);
        Oa.setObjList(b);
      }
      Q(b);
    }
    function c(a) {
      if (a.GID === S.Entity.GID && 1 === a.type)
        return (
          Ca.ui.show(),
          Ca.onCheakResurection(),
          Ca.ui.find(".savepoint").show(),
          Ca.ui.find(".setting, .hotkey,.setoffline,.charselect").hide(),
          S.Entity.remove(a.type),
          !1
        );
      var b = la.get(a.GID);
      if (b) {
        if (1 == a.type)
          return (
            b.objecttype != ja.TYPE_PC && Oa.delobjlist(a.GID),
            (b.isDeath = !0),
            b.remove(a.type),
            ka.remove(null, a.GID),
            S.hasAttackTarget == b && (S.hasAttackTarget = null),
            !1
          );
        Oa.delobjlist(a.GID);
        b.cart && xa.remove(a.GID);
        b.falcon && wa.remove(a.GID);
        b.wolf && Da.remove(a.GID);
        if (b.objecttype === ja.TYPE_PC && a.GID === S.Entity.GID) {
          var c = { effectId: X.EF_DEVIL, ownerAID: b.GID };
          ka.spam(c);
        }
        ka.remove(null, a.GID);
        switch (a.type) {
          case ja.VT.OUTOFSIGHT:
            ka.remove(null, a.GID, null);
            break;
          case ja.VT.EXIT:
          case ja.VT.TELEPORT:
            b._effectState & ma.EffectState.INVISIBLE ||
              ((c = { position: b.position }),
              (c.effectId =
                20030715 > V.value ? X.EF_TELEPORTATION : X.EF_TELEPORTATION2),
              ka.spam(c));
        }
        b.remove(a.type);
      }
    }
    function d(a) {
      var b = la.get(a.GID);
      b && b.walkTo(a.MoveData[0], a.MoveData[1], a.MoveData[2], a.MoveData[3]);
    }
    function e(a) {
      var b = la.get(a.AID);
      b &&
        ((b.position[0] = a.xPos),
        (b.position[1] = a.yPos),
        (b.position[2] = va.getCellHeight(a.xPos, a.yPos)),
        (b.walk.index = b.walk.total),
        b.action === b.ACTION.WALK &&
          b.setAction({
            action: b.ACTION.IDLE,
            frame: 0,
            repeat: !0,
            play: !0,
          }));
    }
    function m(a) {
      var b = la.get(a.AID);
      b &&
        ((b.position[0] = a.xPos),
        (b.position[1] = a.yPos),
        (b.position[2] = va.getCellHeight(a.xPos, a.yPos)));
    }
    function h(a) {
      var b = la.get(a.AID);
      if (
        b &&
        (b.walkTo(b.position[0], b.position[1], a.targetXpos, a.targetYpos),
        b.walk.path.length)
      ) {
        var c = b.walk.speed;
        b.walk.speed = 10;
        b.walk.onEnd = function () {
          b.walk.speed = c;
        };
      }
    }
    function r(a) {
      var b = la.get(a.GID);
      b &&
        a.type in ga.indexes &&
        b.attachments.add({
          frame: ga.indexes[a.type],
          file: "emotion",
          play: !0,
          head: !0,
          depth: 5,
        });
    }
    function q(a) {
      if ((a = la.get(a.AID)))
        ((a.isDeath = !1),
          a.setAction({
            action: a.ACTION.IDLE,
            frame: 0,
            repeat: !0,
            play: !0,
          }),
          a === S.Entity &&
            (Ca.ui.hide(),
            Ca.ui.find(".resurection, .savepoint").hide(),
            Ca.ui.find(" .setting, .hotkey, .setoffline, .charselect").show()));
    }
    function k(a) {
      var b = la.get(a.GID);
      if (b) {
        var c = la.get(a.targetGID),
          d,
          e = b.weapon ? b.weapon : 0,
          f = b.shield ? b.shield : 0;
        b.targetGID = a.targetGID;
        switch (a.action) {
          case 0:
          case 4:
          case 8:
          case 9:
          case 10:
          case 11:
          case 13:
            var g = (d = U.getWeaponSound(e)) ? d[0] : !1,
              h = d ? d[1] : !1,
              k = (d = U.getWeaponSound(f)) ? d[0] : !1;
            d = d ? d[1] : !1;
            if (g && g.includes("bow")) {
              var l = {
                effectId: "ef_arrow_projectile",
                ownerAID: c.GID,
                otherAID: b.GID,
                otherPosition: b.position,
              };
              w.setTimeout(function () {
                ka.spam(l);
              }, 0.75 * a.attackMT);
            }
            g &&
              w.setTimeout(function () {
                qa.play(g);
              }, 0);
            h &&
              w.setTimeout(function () {
                qa.play(h);
              }, 0.25 * a.attackMT);
            2 == a.count &&
              (g &&
                w.setTimeout(function () {
                  qa.play(g);
                }, 200),
              h &&
                w.setTimeout(
                  function () {
                    qa.play(h);
                  },
                  0.25 * a.attackMT + 200,
                ));
            a.leftDamage &&
              (k &&
                w.setTimeout(function () {
                  qa.play(k);
                }, 350),
              d &&
                w.setTimeout(
                  function () {
                    qa.play(h);
                  },
                  0.25 * a.attackMT + 350,
                ));
            if (c) {
              R(a, c);
              if ((d = a.damage ? c : b)) {
                c.objecttype === ja.TYPE_MOB &&
                  0 < a.damage &&
                  11 != b.weaponeffect &&
                  ((l = {
                    effectId: X.EF_HIT1,
                    ownerAID: a.targetGID,
                    startTick: sa.tick + a.attackMT,
                  }),
                  ka.spam(l));
                var n = null;
                switch (a.action) {
                  case 10:
                    n = ra.TYPE.CRIT;
                  case 0:
                  case 4:
                    a.leftDamage
                      ? (ra.add(a.damage, d, sa.tick + a.attackMT / 2, e, n),
                        ra.add(a.leftDamage, d, sa.tick + a.attackMT, f, n))
                      : ra.add(a.damage, d, sa.tick + a.attackMT, e, n);
                    break;
                  case 13:
                    n = ra.TYPE.CRIT;
                  case 8:
                  case 9:
                    a.leftDamage
                      ? (c.objecttype === ja.TYPE_MOB &&
                          0 < a.damage &&
                          (ra.add(
                            a.damage / 2,
                            c,
                            sa.tick + a.attackMT / 3,
                            e,
                            ra.TYPE.COMBO,
                          ),
                          ra.add(
                            a.damage,
                            c,
                            sa.tick + (a.attackMT / 3) * 2,
                            f,
                            ra.TYPE.COMBO,
                          ),
                          ra.add(
                            a.damage + a.leftDamage,
                            c,
                            sa.tick + a.attackMT,
                            e,
                            ra.TYPE.COMBO | ra.TYPE.COMBO_FINAL,
                          )),
                        ra.add(a.damage / 2, d, sa.tick + a.attackMT / 3, e, n),
                        ra.add(
                          a.damage / 2,
                          d,
                          sa.tick + (a.attackMT / 3) * 2,
                          f,
                          n,
                        ),
                        ra.add(a.leftDamage, d, sa.tick + a.attackMT, e, n))
                      : (c.objecttype === ja.TYPE_MOB &&
                          0 < a.damage &&
                          (ra.add(
                            a.damage / 2,
                            c,
                            sa.tick + (a.attackMT / 3) * 2,
                            e,
                            ra.TYPE.COMBO,
                          ),
                          ra.add(
                            a.damage,
                            c,
                            sa.tick + a.attackMT,
                            e,
                            ra.TYPE.COMBO | ra.TYPE.COMBO_FINAL,
                          )),
                        ra.add(
                          a.damage / 2,
                          d,
                          sa.tick + (a.attackMT / 3) * 2,
                          e,
                          n,
                        ),
                        ra.add(a.damage / 2, d, sa.tick + a.attackMT, e, n));
                    break;
                  case 11:
                    ra.add(0, d, sa.tick + a.attackMT, ra.TYPE.MISS);
                }
              }
              b.lookTo(c.position[0], c.position[1]);
            }
            b.attack_speed = a.attackMT;
            b.objecttype === ja.TYPE_MERC
              ? b.setAction({
                  action: b.ACTION.ATTACK2,
                  frame: 0,
                  repeat: !1,
                  play: !0,
                  next: {
                    delay: sa.tick + a.attackMT,
                    action: b.ACTION.IDLE,
                    frame: 0,
                    repeat: !0,
                    play: !0,
                    next: !1,
                  },
                })
              : 2 == a.count
                ? (b.setAction({
                    action: b.ACTION.ATTACK,
                    frame: 0,
                    repeat: !1,
                    play: !0,
                    next: !1,
                  }),
                  setTimeout(function () {
                    b.setAction({
                      action: b.ACTION.ATTACK,
                      frame: 0,
                      repeat: !1,
                      play: !0,
                      next: {
                        delay: sa.tick + a.attackMT,
                        action: b.ACTION.READYFIGHT,
                        frame: 0,
                        repeat: !0,
                        play: !0,
                        next: !1,
                      },
                    });
                  }, a.attackMT / 2))
                : b.setAction({
                    action: b.ACTION.ATTACK,
                    frame: 0,
                    repeat: !1,
                    play: !0,
                    next: {
                      delay: sa.tick + a.attackMT,
                      action: b.ACTION.READYFIGHT,
                      frame: 0,
                      repeat: !0,
                      play: !0,
                      next: !1,
                    },
                  });
            b.GID === S.Entity.GID &&
              900 < S.pet.friendly &&
              (S.pet.lastTalk || 0) + 1e4 < Date.now() &&
              3 > parseInt(10 * Math.random()) &&
              ((c = U.getPetHungryState(S.pet.oldHungry)),
              (c = U.getPetTalkNumber(S.pet.job, ta.PM_HUNTING, c)),
              (e = new ba.CZ.PET_ACT()),
              (e.data = c),
              Y.sendPacket(e),
              (S.pet.lastTalk = Date.now()));
            break;
          case 1:
            b.setAction({
              action: b.ACTION.PICKUP,
              frame: 0,
              repeat: !1,
              play: !0,
              next: {
                action: b.ACTION.IDLE,
                frame: 0,
                repeat: !0,
                play: !0,
                next: !1,
              },
            });
            c && b.lookTo(c.position[0], c.position[1]);
            break;
          case 2:
            b.setAction({
              action: b.ACTION.SIT,
              frame: 0,
              repeat: !0,
              play: !0,
            });
            break;
          case 3:
            b.setAction({
              action: b.ACTION.IDLE,
              frame: 0,
              repeat: !0,
              play: !0,
            });
        }
      }
    }
    function g(a) {
      var b, c;
      a.msg = a.msg.replace(/\: \|\d{2}/, ": ");
      if (Ga.isOpen) Ga.message(a.msg);
      else {
        c = ya.TYPE.PUBLIC;
        if ((b = la.get(a.GID)))
          (b.dialog.set(a.msg),
            b === S.Entity
              ? (c |= ya.TYPE.SELF)
              : b.isAdmin && (c |= ya.TYPE.ADMIN));
        ya.addText(a.msg, c);
      }
    }
    function t(a) {
      var b = a.msg.split("\x3cmsg\x3e");
      if (3 == b.length && "" == b[0] && "" != b[1] && "" == b[2])
        return (Za.setMsg(b[1]), !1);
      b = a.msg.split("\x3cmapname\x3e");
      if (3 == b.length && "" == b[0] && "" != b[1] && "" == b[2])
        return (Za.setMapname(b[1]), !1);
      var c =
        "rgb(" +
        [
          a.color & 255,
          (a.color & 65280) >> 8,
          (a.color & 16711680) >> 16,
        ].join() +
        ")";
      a.msg = a.msg.replace(/\: \|\d{2}/, ": ");
      (b = la.get(a.accountID)) && S.Entity.GID != b.GID && b.dialog.set(a.msg);
      ya.addText(a.msg, ya.TYPE.PUBLIC, c);
    }
    function l(a) {
      var b = la.get(a.AID);
      b &&
        b.display &&
        ((b.display.guild_rank = a.RName || ""),
        b.display.load === b.display.TYPE.COMPLETE &&
          b.display.update("white"));
    }
    function f(a) {
      var b = la.get(a.AID);
      if (b) {
        if (b.objecttype == ja.TYPE_SLAVE) return !1;
        b.display.name = a.CName;
        b.display.party_name = a.PName || "";
        b.display.guild_name = a.GName || "";
        b.display.guild_rank = a.RName || "";
        b.display.title = a.TitleID ? Z[a.TitleID] : "";
        b.display.load = b.display.TYPE.COMPLETE;
        b.GUID
          ? ia.requestGuildEmblem(b.GUID, b.GEmblemVer, function (a) {
              b.display.emblem = a;
              b.display.update(
                b.objecttype === ja.TYPE_MOB
                  ? "#ffc6c6"
                  : b.objecttype === ja.TYPE_NPC
                    ? "#94bdf7"
                    : "white",
              );
            })
          : (b.display.emblem = null);
        b.display.update(
          b.objecttype === ja.TYPE_MOB
            ? "#ffc6c6"
            : b.objecttype === ja.TYPE_NPC
              ? "#94bdf7"
              : "white",
        );
        b.objecttype != ja.TYPE_MOB && b.display.add();
      }
    }
    function n(a) {
      var b = la.get(a.AID);
      b && ((b.life.hp = a.hp), (b.life.hp_max = a.maxhp), b.life.update());
    }
    function p(a) {
      var b = la.get(a.npcID);
      if (9999 !== a.effect) {
        var c = a.effect + 81;
        b &&
          a.effect in ga.indexes &&
          b.attachments.add({
            frame: ga.indexes[c],
            file: "emotion",
            play: !0,
            head: !0,
            repeat: !0,
            depth: 5,
          });
      }
      switch (a.color + 1) {
        case 1:
          b = 16776960;
          break;
        case 2:
          b = 16753920;
          break;
        case 3:
          b = 57706;
          break;
        case 4:
          b = 8388736;
          break;
        default:
          return;
      }
      Ja.addNpcMark(a.npcID, a.xPos, a.yPos, b, Infinity);
    }
    function u(a) {
      var b = la.get(a.AID);
      b &&
        ((b.direction = [4, 3, 2, 1, 0, 7, 6, 5][a.dir]),
        (b.headDir = a.headDir));
    }
    function v(a) {
      var b = la.get(a.GID);
      if (b)
        switch (a.type) {
          case 0:
            b.objecttype === ja.TYPE_EFFECT ||
            b.objecttype === ja.TYPE_UNIT ||
            b.objecttype === ja.TYPE_TRAP ||
            b.objecttype === ja.TYPE_WARP
              ? ka.spamSkillZone(
                  a.value,
                  b.position[0],
                  b.position[1],
                  a.GID,
                  b.creatorGID,
                )
              : ((b.job = a.value),
                b === S.Entity && Fa.update("job", a.value));
            break;
          case 1:
            b.head = a.value;
            break;
          case 2:
            a instanceof ba.ZC.SPRITE_CHANGE2
              ? ((b.weapon = a.value), (b.shield = a.value1))
              : (b.weapon = a.value);
            break;
          case 3:
            b.accessory = a.value;
            break;
          case 4:
            b.accessory2 = a.value;
            break;
          case 5:
            b.accessory3 = a.value;
            break;
          case 6:
            b.headpalette = a.value;
            break;
          case 7:
            b.bodypalette = a.value;
            break;
          case 8:
            b.shield = a.value;
            break;
          case 12:
            b.robe = a.value;
        }
    }
    function A(a) {
      var b = la.get(a.GID);
      b && (b.job = a.value);
    }
    function D(a) {
      var b = la.get(a.srcAID),
        c = la.get(a.targetAID);
      !b ||
        (b.objecttype !== ja.TYPE_PC &&
          b.objecttype !== ja.TYPE_DISGUISED &&
          b.objecttype !== ja.TYPE_PET &&
          b.objecttype !== ja.TYPE_HOM &&
          b.objecttype !== ja.TYPE_MERC &&
          b.objecttype !== ja.TYPE_ELEM) ||
        Qa.includes(a.SKID) ||
        b.dialog.set(
          ((pa[a.SKID] && pa[a.SKID].SkillName) || "Unknown Skill") + " !!",
          "white",
        );
      if (b && b.action !== b.ACTION.DIE && b.action !== b.ACTION.SIT)
        if (a.SKID in ha) {
          var d = ha[a.SKID];
          d && b.setAction(d(b, sa.tick));
        } else b.setAction(ha.DEFAULT(b, sa.tick));
      if (c) {
        b && c !== b && b.lookTo(c.position[0], c.position[1]);
        if (
          a.SKID === ca.AL_HEAL ||
          a.SKID === ca.AB_HIGHNESSHEAL ||
          a.SKID === ca.AB_CHEAL
        )
          (ra.add(a.level, c, sa.tick, null, ra.TYPE.HEAL),
            qa.playPosition("_heal_effect.wav", c.position));
        a.SKID === ca.GC_ROLLINGCUTTER &&
          c.RollCounter &&
          ((b = {
            effectId: X.EF_ROLLING1 + c.RollCounter - 1,
            ownerAID: c.GID,
          }),
          ka.spam(b));
        a.SKID === ca.TK_SEVENWIND &&
          a.level &&
          ((b = { effectId: X.EF_BEGINASURA1 + a.level - 1, ownerAID: c.GID }),
          ka.spam(b));
        ka.spamSkill(a.SKID, a.targetAID, null, null, a.srcAID);
        1 == a.result &&
          ka.spamSkillSuccess(a.SKID, a.targetAID, null, a.srcAID);
        S.Entity == c &&
          154 == a.SKID &&
          1 == a.result &&
          (za.append(),
          za.setListPushCart(),
          za.setTitle("\u624b\u63a8\u8f66\u76ee\u5f55"),
          (za.onIndexSelected = function (a) {
            switch (a) {
              case 2:
                if (40 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u6728\u8d28\u624b\u63a8\u8f66\u9700\u898140\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 3:
                if (65 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u5de1\u6e38\u624b\u63a8\u8f66\u9700\u898165\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 4:
                if (80 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u7279\u5356\u624b\u63a8\u8f66\u9700\u898180\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 5:
                if (90 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u8c6a\u534e\u624b\u63a8\u8f66\u9700\u898190\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 6:
                if (105 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u96e8\u4f1e\u624b\u63a8\u8f66\u9700\u8981105\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 7:
                if (115 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u5192\u9669\u624b\u63a8\u8f66\u9700\u8981115\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 8:
                if (125 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u52c7\u8005\u624b\u63a8\u8f66\u9700\u8981125\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
                break;
              case 9:
                if (135 > S.Entity.clevel)
                  return (
                    Ea.showMessageBox(
                      "\u534e\u4e3d\u624b\u63a8\u8f66\u9700\u8981135\u7ea7\u4ee5\u4e0a\u624d\u80fd\u4f7f\u7528\u3002",
                      "ok",
                    ),
                    !1
                  );
            }
            var b = new ba.CZ.REQ_CHANGECART();
            b.num = a;
            Y.sendPacket(b);
          }));
        c &&
          349 == a.SKID &&
          (a.result
            ? ((c.explosion = 1),
              (c.effectColor[0] = 1),
              (c.effectColor[1] = 0.7),
              (c.effectColor[2] = 0.7))
            : ((c.explosion = 0),
              (c.effectColor[0] = 1),
              (c.effectColor[1] = 1),
              (c.effectColor[2] = 1)));
      }
    }
    function B(a) {
      za.append();
      za.setListPushCart2();
      za.setTitle("\u624b\u63a8\u8f66\u76ee\u5f55");
      za.onIndexSelected = function (b) {
        var c = new ba.CZ.SELECTCART();
        c.AID = a.AID;
        c.type = 9 + b;
        Y.sendPacket(c);
      };
    }
    function O(a) {
      ka.spamSkillZone(a.job, a.xPos, a.yPos, a.AID, a.creatorAID);
    }
    function C(a) {
      ka.remove(null, a.AID);
      (a = la.get(a.AID)) && a.remove();
    }
    function y(a) {
      var b = la.get(a.AID),
        c = la.get(a.targetID),
        d;
      if (
        b &&
        ((a.attackMT = Math.min(a.attackMT, a.attackedMT)),
        (a.attackMT = Math.max(200, a.attackMT)),
        (b.attack_speed = a.attackMT),
        (b.amotionTick = sa.tick + a.attackMT),
        (d = 0),
        b.weapon && (d = b.weapon),
        Qa.includes(a.SKID) ||
          (b.objecttype !== ja.TYPE_PC &&
            b.objecttype !== ja.TYPE_DISGUISED &&
            b.objecttype !== ja.TYPE_PET &&
            b.objecttype !== ja.TYPE_HOM &&
            b.objecttype !== ja.TYPE_MERC &&
            b.objecttype !== ja.TYPE_ELEM) ||
          b.dialog.set(
            ((pa[a.SKID] && pa[a.SKID].SkillName) || "Unknown Skill") + " !!",
          ),
        b.action !== b.ACTION.DIE && b.action !== b.ACTION.SIT)
      ) {
        if (a.SKID in ha) {
          var e = ha[a.SKID];
          e && b.setAction(e(b, sa.tick));
        } else b.setAction(ha.DEFAULT(b, sa.tick));
        if (
          b.GID === S.Entity.GID &&
          900 < S.pet.friendly &&
          (S.pet.lastTalk || 0) + 1e4 < Date.now() &&
          3 > parseInt(10 * Math.random())
        ) {
          var e = U.getPetHungryState(S.pet.oldHungry),
            e = U.getPetTalkNumber(S.pet.job, ta.PM_HUNTING, e),
            f = new ba.CZ.PET_ACT();
          f.data = e;
          Y.sendPacket(f);
          S.pet.lastTalk = Date.now();
        }
      }
      if (c && (e = a.damage ? c : b) && (b != c || 6 != a.action)) {
        R(a, c);
        for (
          var f = e.objecttype !== ja.TYPE_PC && 1 < a.count,
            g = Ha.includes(a.SKID),
            h = 0;
          h < a.count;
          ++h
        ) {
          ka.spamSkillBeforeHit(a.SKID, a.targetID, sa.tick + 200 * h, a.AID);
          var k = h,
            l = sa.tick + a.attackMT + 200 * h;
          a.damage && ka.spamSkillHit(a.SKID, a.targetID, l, a.AID);
          !f && g && a.damage
            ? ra.add(
                a.damage / a.count,
                e,
                l,
                d,
                ra.TYPE.COMBO_B | (k + 1 === a.count ? ra.TYPE.COMBO_FINAL : 0),
              )
            : ra.add(a.damage / a.count, e, l, d);
          f &&
            a.damage &&
            ra.add(
              (a.damage / a.count) * (k + 1),
              e,
              l,
              d,
              (g ? ra.TYPE.COMBO_B : ra.TYPE.COMBO) |
                (k + 1 === a.count ? ra.TYPE.COMBO_FINAL : 0),
            );
        }
      }
      b &&
        c &&
        5 != a.action &&
        7 != a.SKID &&
        81 != a.SKID &&
        406 != a.SKID &&
        ka.spamSkill(a.SKID, a.targetID, null, sa.tick, a.AID);
    }
    function z(a) {
      var b = la.get(a.AID),
        c = la.get(a.targetID),
        d = !1;
      if (b) {
        var e;
        e = !0;
        var f = {
          action: b.ACTION.READYFIGHT,
          frame: 0,
          repeat: !0,
          play: !0,
          next: !1,
        };
        a.delayTime &&
          ((e = a.SKID in oa && oa[a.SKID].hideCastBar) ||
            b.cast.set(a.delayTime),
          (f = e = !1));
        b.objecttype === ja.TYPE_PC &&
          b.setAction({
            action: b.ACTION[(pa[a.SKID] && pa[a.SKID].ActionType) || "SKILL"],
            frame: 0,
            repeat: !1,
            play: e,
            next: f,
          });
        a.SKID == ca.KN_AUTOCOUNTER &&
          (b.cast.set(1e3), b === S.Entity && (S.underAutoCounter = !0));
        if (a.SKID === ca.BA_FROSTJOKE && b.GID == S.Entity.GID) {
          if ((e = U.getRandomJoke()))
            (ya.onRequestTalk("", e, ya.TYPE.PUBLIC), (d = !0));
        } else
          a.SKID === ca.DC_SCREAM &&
            b.GID == S.Entity.GID &&
            (e = U.getRandomScream()) &&
            (ya.onRequestTalk("", e, ya.TYPE.PUBLIC), (d = !0));
        if (
          b.objecttype === ja.TYPE_PC ||
          b.objecttype === ja.TYPE_DISGUISED ||
          b.objecttype === ja.TYPE_PET ||
          b.objecttype === ja.TYPE_HOM ||
          b.objecttype === ja.TYPE_MERC ||
          b.objecttype === ja.TYPE_ELEM
        )
          Qa.includes(a.SKID) ||
            d ||
            b.dialog.set(
              ((pa[a.SKID] && pa[a.SKID].SkillName) || "Unknown Skill") + " !!",
              "white",
            );
        ka.spamSkillCast(a.SKID, a.AID, null, a.targetID);
        c && c !== b
          ? (b.lookTo(c.position[0], c.position[1]),
            a.delayTime &&
              ((c = {
                effectId: X.EF_LOCKON,
                ownerAID: c.GID,
                position: c.position,
                duration: a.delayTime,
              }),
              ka.spam(c)))
          : a.xPos &&
            a.yPos &&
            (b.lookTo(a.xPos, a.yPos),
            a.delayTime &&
              ((c = U.getSkillInfo(a.SKID)),
              (c = {
                effectId: X.EF_GROUNDSAMPLE,
                skillId: a.SKID,
                skillRange: c.AttackRange[0],
                position: [a.xPos, a.yPos, va.getCellHeight(a.yPos, a.yPos)],
                duration: a.delayTime,
                otherAID: b.GID,
              }),
              ka.spam(c)));
        c = a.SKID in oa && oa[a.SKID].hideCastAura;
        if (b && a.delayTime && !c) {
          c = {
            effectId: X.EF_BEGINSPELL,
            ownerAID: b.GID,
            position: b.position,
            duration: a.delayTime,
          };
          switch (a.property) {
            case 0:
              c.effectId = X.EF_BEGINSPELL;
              break;
            case 1:
              c.effectId = X.EF_BEGINSPELL2;
              break;
            case 2:
              c.effectId = X.EF_BEGINSPELL5;
              break;
            case 3:
              c.effectId = X.EF_BEGINSPELL3;
              break;
            case 4:
              c.effectId = X.EF_BEGINSPELL4;
              break;
            case 5:
              c.effectId = X.EF_BEGINSPELL7;
              break;
            case 6:
              c.effectId = X.EF_BEGINSPELL6;
              break;
            case 7:
              c.effectId = X.EF_DARKCASTING;
              break;
            case 8:
              c.effectId = X.EF_BEGINSPELL6;
              break;
            case 9:
              c.effectId = X.EF_DARKCASTING;
          }
          ka.spam(c);
        }
      }
    }
    function J(a) {
      var b = la.get(a.AID);
      if (
        b &&
        (b.cast.clean(),
        ka.remove(null, b.GID, [12, 54, 55, 56, 57, 58, 59, 454, 60, 513]),
        ka.remove(Aa, b.GID),
        ka.remove(ua, b.GID),
        ka.remove(Ba, b.GID),
        b === S.Entity && S.underAutoCounter)
      ) {
        if (0 < S.Entity.life.hp)
          var c = { effectId: X.EF_AUTOCOUNTER, ownerAID: a.AID };
        ka.spam(c);
        S.underAutoCounter = !1;
      }
    }
    function I(a) {
      var b = la.get(a.AID);
      if (b) {
        var c = 0,
          d = 0;
        a.val && 0 < a.val[0] && (d = a.val[0]);
        a.state && (c = a.state);
        var e = new Float32Array([
          b.effectColor[0],
          b.effectColor[1],
          b.effectColor[2],
          b.effectColor[3],
        ]);
        switch (a.index) {
          case fa.CLAIRVOYANCE:
            b === S.Entity &&
              ((S.Character.intravision = a.state),
              la.forEach(function (a) {
                a.effectState = a.effectState;
              }));
            break;
          case fa.ON_PUSH_CART:
            b.cart = "undefined" !== typeof a.val ? a.val[0] : a.state;
            b === S.Entity &&
              ((S.Entity.cart = b.cart), S.Entity.cart || Pa.ui.hide());
            xa.remove(a.AID);
            b.cart && b._effectStateColor[3] && xa.add(b, b.cart);
            break;
          case fa.FALCON:
            b.falcon = a.state;
            b === S.Entity && (S.Entity.falcon = b.falcon);
            wa.remove(a.AID);
            b.falcon && b._effectStateColor[3] && wa.add(b);
            break;
          case fa.RIDING:
            b.riding = 1 == c || 0 < d ? !0 : !1;
            b.effectState = b.effectState;
            b.effectColor = e;
            break;
          case fa.ALL_RIDING:
            1 == c || 0 < d
              ? ((b.riding_ = !0), (b.allRidingState = 1))
              : ((b.riding_ = !1), (b.allRidingState = 0));
            b.effectColor = e;
            break;
          case fa.HIDING:
            c = { effectId: X.EF_SUMMONSLAVE, ownerAID: a.AID };
            1 == a.state && (c.effectId = X.EF_BASH);
            ka.spam(c);
            break;
          case fa.MARIONETTE_MASTER:
          case fa.MARIONETTE:
          case fa.TWOHANDQUICKEN:
          case fa.ONEHANDQUICKEN:
          case fa.SPEARQUICKEN:
          case fa.LKCONCENTRATION:
          case fa.BERSERK:
          case fa.ENERGYCOAT:
          case fa.OVERTHRUST:
          case fa.OVERTHRUSTMAX:
          case fa.SWOO:
          case fa.SKE:
          case fa.NJ_BUNSINJYUTSU:
          case fa.STEELBODY:
          case fa.AURABLADE:
          case fa.SG_WARM:
          case fa.SG_SUN_WARM:
          case fa.SG_MOON_WARM:
          case fa.SG_STAR_WARM:
          case fa.KAITE:
          case fa.SOULLINK:
          case fa.PROPERTYUNDEAD:
          case fa.DA_CONTRACT:
            b.toggleOpt3(a.index, a.state);
            break;
          case fa.RUN:
            c = { effectId: X.EF_STOPEFFECT, ownerAID: a.AID };
            1 == a.state && (c.effectId = X.EF_RUN);
            ka.spam(c);
            break;
          case fa.TING:
            c = { effectId: X.EF_QUAKEBODY, ownerAID: a.AID };
            ka.spam(c);
            break;
          case fa.STORMKICK_ON:
          case fa.STORMKICK_READY:
            b.setAction({
              action: b.ACTION.SKILL,
              frame: 0,
              repeat: !1,
              play: !1,
              next: !1,
            });
            break;
          case fa.DOWNKICK_ON:
          case fa.DOWNKICK_READY:
            b.setAction({
              action: b.ACTION.SKILL,
              frame: 2,
              repeat: !1,
              play: !1,
              next: !1,
            });
            break;
          case fa.TURNKICK_ON:
          case fa.TURNKICK_READY:
            b.setAction({
              action: b.ACTION.SKILL,
              frame: 3,
              repeat: !1,
              play: !1,
              next: !1,
            });
            break;
          case fa.COUNTER_ON:
          case fa.COUNTER_READY:
            b.setAction({
              action: b.ACTION.SKILL,
              frame: 4,
              repeat: !1,
              play: !1,
              next: !1,
            });
            break;
          case fa.DODGE_ON:
          case fa.DODGE_READY:
            b.setAction({
              action: b.ACTION.PICKUP,
              frame: 1,
              repeat: !1,
              play: !1,
              next: !1,
            });
            break;
          case fa.ROLLINGCUTTER:
            b.RollCounter = 1 == a.state ? a.val[0] : 0;
            break;
          case fa.CAMOUFLAGE:
            b.Camouflage = 1 == a.state ? a.val[0] : 0;
            b.effectState = b.effectState;
            break;
          case fa.SUMMON1:
            b.Summon1 = 1 == a.state ? a.val[0] : 0;
            L(b);
            break;
          case fa.SUMMON2:
            b.Summon2 = 1 == a.state ? a.val[0] : 0;
            L(b);
            break;
          case fa.SUMMON3:
            b.Summon3 = 1 == a.state ? a.val[0] : 0;
            L(b);
            break;
          case fa.SUMMON4:
            b.Summon4 = 1 == a.state ? a.val[0] : 0;
            L(b);
            break;
          case fa.SUMMON5:
            b.Summon5 = 1 == a.state ? a.val[0] : 0;
            L(b);
            break;
          case fa.STEALTHFIELD:
            b.Stealthfield = 1 == a.state ? a.val[0] : 0;
            b.effectState = b.effectState;
            break;
          case fa.SHADOWFORM:
            b.Shadowform = 1 == a.state ? a.val[0] : 0;
            b.effectState = b.effectState;
            break;
          case fa.TRICKDEAD:
            1 == a.state &&
              (b.setAction({
                action: b.ACTION.DIE,
                frame: 0,
                repeat: !1,
                play: !0,
                next: !1,
              }),
              (b.isTrickDead = !0));
            0 == a.state &&
              (b.setAction({
                action: b.ACTION.IDLE,
                frame: 0,
                repeat: !1,
                play: !0,
                next: !1,
              }),
              (b.isTrickDead = !1));
            break;
          case fa.ILLUSION:
            b.isHallucinating = 1 == a.state ? !0 : !1;
            break;
          case fa.STOP:
            1 == a.state
              ? b.attachments.add({
                  repeat: !0,
                  uid: "status-stop",
                  file: "\u00bd\u00ba\u00c5\u00e9",
                })
              : b.attachments.remove("status-stop");
            break;
          case fa.C_MARKER:
            1 == a.state &&
              ((c = { effectId: "ef_c_marker2", ownerAID: a.AID }), ka.spam(c));
            break;
          case fa.POSTDELAY:
            S.Entity == b &&
              ((S.Entity.startTickCD = Date.now()),
              (S.Entity.RemainMS = a.RemainMS),
              La.addCooldown(a.RemainMS));
            b.setAction({
              action: b.ACTION.SKILL,
              frame: 0,
              repeat: !1,
              play: !0,
              next: {
                action: b.ACTION.IDLE,
                frame: 0,
                repeat: !0,
                play: !0,
                next: !1,
              },
            });
            break;
          case fa.TRICKDEAD:
            1 == c
              ? b.setAction({
                  action: b.ACTION.DIE,
                  repeat: !0,
                  play: !0,
                  frame: 0,
                  next: !1,
                })
              : b.setAction({
                  action: b.ACTION.IDLE,
                  frame: 0,
                  repeat: !0,
                  play: !0,
                  next: !1,
                });
            break;
          case fa.TWOHANDQUICKEN:
          case fa.SPEARQUICKEN:
            1 == c
              ? ((b.virtue = 1),
                (b.effectColor[0] = 0.8),
                (b.effectColor[1] = 0.8),
                (b.effectColor[2] = 0))
              : ((b.virtue = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1),
                (b.effectColor[2] = 1));
            break;
          case fa.OVERTHRUST:
            1 == c
              ? ((b.virtue = 2),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 0.7),
                (b.effectColor[2] = 0.7))
              : ((b.virtue = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1),
                (b.effectColor[2] = 1));
            break;
          case fa.ENERGYCOAT:
            1 == c
              ? ((b.virtue = 4),
                (b.effectColor[0] = 0.7),
                (b.effectColor[1] = 0.7))
              : ((b.virtue = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1));
            b.effectColor[2] = 1;
            break;
          case fa.MONSTER_TRANSFORM:
          case fa.ACTIVE_MONSTER_TRANSFORM:
            1 == c || 0 < d
              ? b.job != d &&
                ((b.tranfrom_bjob = b._job),
                (b.tranfrom_btype = b.objecttype),
                (b.tranfrom_costume = b.costume),
                (b.job = d),
                (b.objecttype = 5),
                (b.costume = 0),
                b.set(b))
              : -1 < b.tranfrom_bjob &&
                ((b.job = b.tranfrom_bjob),
                (b.objecttype = b.tranfrom_btype),
                (b.costume = b.tranfrom_costume),
                b.set(b),
                (b.tranfrom_bjob = -1),
                (b.tranfrom_btype = -1),
                (b.tranfrom_costume = -1));
            break;
          case fa.ASSUMPTIO:
          case fa.ASSUMPTIO2:
            b.ghost =
              1 == c || 0 < d
                ? { xSize: 1.2, ySize: 1.1 }
                : { xSize: 1, ySize: 1 };
            break;
          case fa.EXPLOSIONSPIRITS:
            1 == c
              ? ((b.explosion = 1),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 0.7),
                (b.effectColor[2] = 0.7))
              : ((b.explosion = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1),
                (b.effectColor[2] = 1));
            break;
          case fa.BERSERK:
            1 == c
              ? ((b.berserk = 1),
                (b.effectColor[0] = 2),
                (b.effectColor[1] = 1.2))
              : ((b.berserk = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1));
            b.effectColor[2] = 1;
            break;
          case fa.SOULLINK:
            1 == c
              ? ((b.soullink = 1),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1),
                (b.effectColor[2] = 2))
              : ((b.soullink = 0),
                (b.effectColor[0] = 1),
                (b.effectColor[1] = 1),
                (b.effectColor[2] = 1));
            break;
          case fa.DEVIL1:
            b.healthState = 1 == c ? 16 : 0;
        }
        b === S.Entity && Ka.update(a.index, a.state, d, a.RemainMS);
        Q(b);
      }
    }
    function L(a) {
      a.Summon1 || a.Summon2 || a.Summon3 || a.Summon4 || a.Summon5
        ? (ka.spam({
            effectId: "temporary_warlock_sphere",
            ownerAID: a.GID,
            persistent: !1,
          }),
          (a.WarlockSpheres = !0))
        : a.WarlockSpheres &&
          (ka.remove(null, a.GID, "temporary_warlock_sphere"),
          (a.WarlockSpheres = !1));
    }
    function x(a) {
      var b = la.get(a.AID);
      b &&
        ((b.bodyState = a.bodyState),
        (b.healthState = a.healthState),
        (b.effectState = a.effectState),
        (b.isPKModeON = a.isPKModeON),
        Q(b));
    }
    function N(a) {
      var b;
      if (a instanceof ba.ZC.STORE_ENTRY)
        (b = la.get(a.makerAID)) &&
          b.room.create(
            a.storeName,
            a.makerAID,
            b.room.constructor.Type.BUY_SHOP,
            !0,
          );
      else if (a instanceof ba.ZC.BUYING_STORE_ENTRY)
        (b = la.get(a.makerAID)) &&
          b.room.create(
            a.storeName,
            a.makerAID,
            b.room.constructor.Type.SELL_SHOP,
            !0,
          );
      else if (a instanceof ba.ZC.ROOM_NEWENTRY && (b = la.get(a.AID))) {
        var c = b.room.constructor.Type.PUBLIC_CHAT,
          d = a.title + "(" + a.curcount + "/" + a.maxcount + ")";
        switch (a.type) {
          case 0:
            c = b.room.constructor.Type.PRIVATE_CHAT;
            break;
          case 3:
            d = a.title;
        }
        b.room.title = a.title;
        b.room.limit = a.maxcount;
        b.room.count = a.curcount;
        b.room.create(d, a.roomID, c, !0);
      }
    }
    function E(a) {
      if ("roomID" in a)
        la.forEach(function (b) {
          return b.room.id === a.roomID ? (b.room.remove(), !1) : !0;
        });
      else {
        var b = la.get(a.makerAID);
        b && b.room.remove();
      }
    }
    function F(a, b, c) {
      a.lookTo(b.position[0], b.position[1]);
      a.toggleOpt3(fa.BLADESTOP, c);
      1 == c &&
        a.setAction({
          action: a.ACTION.READYFIGHT,
          frame: 0,
          repeat: !1,
          play: !0,
          next: !1,
        });
      0 == c &&
        a.setAction({
          action: a.ACTION.IDLE,
          frame: 0,
          repeat: !1,
          play: !0,
          next: !1,
        });
    }
    function G(a) {
      var b = la.get(a.srcAID),
        c = la.get(a.destAID);
      b && c && (F(b, c, a.flag), F(c, b, a.flag));
    }
    function H(a) {
      1 == a.expType &&
        (1 == a.varID &&
          ya.addText(
            "Experience gained from Quest, Base:" + a.amount,
            null,
            "#A442DC",
          ),
        2 == a.varID &&
          ya.addText(
            "Experience gained from Quest, Job:" + a.amount,
            null,
            "#A442DC",
          ));
    }
    function K(a) {
      Ja.removeNpcMark("mvp");
      0 == a.infoType
        ? ya.addText(U.getMessage(1223), ya.TYPE.ERROR)
        : 1 == a.infoType
          ? Ja.addNpcMark("mvp", a.xPos, a.yPos, 16711680, Infinity)
          : 3 == a.infoType &&
            ya.addText(
              "Boss\u7ea7\u9b54\u7269 '" +
                a.name +
                "'\u8ddd\u79bb\u590d\u6d3b\u8fd8\u6709 " +
                a.minHour +
                "\u5c0f\u65f6:" +
                a.minMinute +
                "\u5206",
              ya.TYPE.PUBLIC,
            );
    }
    function P(a) {
      ka.spam({ effectId: X.EF_MVP, ownerAID: a.AID });
    }
    function M(a) {
      a = U.getItemInfo(a.ITID);
      ya.addText(U.getMessage(143), ya.TYPE.BLUE);
      ya.addText(a.identifiedDiSPlayName, ya.TYPE.BLUE);
    }
    function R(a, b) {
      if (
        (0 < a.damage || 0 < a.leftDamage) &&
        4 !== a.action &&
        9 !== a.action &&
        11 !== a.action
      )
        for (
          var c = function () {
              b.action !== b.ACTION.DIE &&
                b.setAction({
                  action: b.ACTION.HURT,
                  frame: 0,
                  repeat: !1,
                  play: !0,
                  next: {
                    action: b.ACTION.READYFIGHT,
                    delay: a.attackedMT + 0,
                    frame: 0,
                    repeat: !0,
                    play: !0,
                  },
                });
            },
            d = a.count || 1,
            e = 0;
          e < d;
          e++
        )
          (a.damage && w.setTimeout(c, a.attackMT + 200 * e),
            a.leftDamage && w.setTimeout(c, a.attackMT + 350 * e));
    }
    function Q(a) {
      if (S.Playing && 99 <= a.clevel) {
        var b =
          a._effectState &
            (ma.EffectState.INVISIBLE |
              ma.EffectState.HIDE |
              ma.EffectState.CLOAK |
              ma.EffectState.CHASEWALK) ||
          !!a.Shadowform ||
          !!a.Camouflage ||
          !!a.Stealthfield;
        aa.aura && !b
          ? a.auraVisible ||
            (ka.spam({
              ownerAID: a.GID,
              position: a.position,
              effectId: X.EF_LEVEL99,
            }),
            ka.spam({
              ownerAID: a.GID,
              position: a.position,
              effectId: X.EF_LEVEL99_2,
            }),
            ka.spam({
              ownerAID: a.GID,
              position: a.position,
              effectId: X.EF_LEVEL99_3,
            }),
            (a.auraVisible = !0))
          : a.auraVisible &&
            (ka.remove(null, a.GID, X.EF_LEVEL99),
            ka.remove(null, a.GID, X.EF_LEVEL99_2),
            ka.remove(null, a.GID, X.EF_LEVEL99_3),
            (a.auraVisible = !1));
      }
    }
    function ea(a) {
      S.Entity.display.title = a.ACHID ? Z[a.ACHID] : "";
      S.Entity.display.update(
        S.Entity.objecttype === ja.TYPE_MOB
          ? "#ffc6c6"
          : S.Entity.objecttype === ja.TYPE_NPC
            ? "#94bdf7"
            : "white",
      );
    }
    function T(a) {
      var b = la.get(a.AID);
      b &&
        (w.clearTimeout(b._TimeOut),
        (b._TimeOut = w.setTimeout(function () {
          ka.removeSpirits(a.AID);
          b.spirs = 5 < a.num ? 5 : a.num;
          0 < b.spirs && ka.spam({ effectId: 2010 + b.spirs, ownerAID: a.AID });
        }, 200)));
    }
    function W(a) {
      Va.onCreateBookingLog(a);
    }
    function da(a) {
      Va.onDelBookingLog(a);
    }
    var U = a("DB/DBManager"),
      ca = a("DB/Skills/SkillConst"),
      pa = a("DB/Skills/SkillInfo"),
      fa = a("DB/Status/StatusConst"),
      ma = a("DB/Status/StatusState"),
      na = a("DB/Mercenary/MercenaryTable"),
      ga = a("DB/Emotions"),
      oa = a("DB/Skills/SkillEffect"),
      ha = a("DB/Skills/SkillAction"),
      Z = a("DB/Items/TitleTable"),
      X = a("DB/Effects/EffectConst"),
      ta = a("DB/Pets/PetMessageConst"),
      qa = a("Audio/SoundManager"),
      w = a("Core/Events"),
      ia = a("Engine/MapEngine/Guild"),
      S = a("Engine/SessionStorage"),
      Y = a("Network/NetworkManager"),
      ba = a("Network/PacketStructure"),
      V = a("Network/PacketVerManager"),
      aa = a("Preferences/Map"),
      va = a("Renderer/Map/Altitude"),
      sa = a("Renderer/Renderer"),
      la = a("Renderer/EntityManager"),
      ja = a("Renderer/Entity/Entity"),
      ka = a("Renderer/EffectManager");
    a("Renderer/Map/Effects");
    var ra = a("Renderer/Effects/Damage"),
      ua = a("Renderer/Effects/MagicTarget"),
      Aa = a("Renderer/Effects/LockOnTarget"),
      Ba = a("Renderer/Effects/MagicRing");
    a("Renderer/Effects/StrEffect");
    a("Renderer/Map/Effects");
    var xa = a("Renderer/CartObject"),
      wa = a("Renderer/FalconObject"),
      Da = a("Renderer/WolfObject"),
      Ea = a("UI/UIManager"),
      Fa = a("UI/Components/BasicInfo/BasicInfo"),
      ya = a("UI/Components/ChatBox/ChatBox"),
      Ga = a("UI/Components/ChatRoom/ChatRoom"),
      Ca = a("UI/Components/Escape/Escape");
    a("UI/Components/Inventory/Inventory");
    var Ja = a("UI/Components/MiniMap/MiniMap"),
      La = a("UI/Components/ShortCut/ShortCut"),
      Ka = a("UI/Components/StatusIcons/StatusIcons"),
      Pa = a("UI/Components/OnPushCart/OnPushCart"),
      za = a("UI/Components/ItemSelection/ItemSelection"),
      Oa = a("UI/Components/vbk/vbk"),
      Za = a("UI/Components/ItemObtain/ItemObtain"),
      Va = a("UI/Components/PartyBookingReg/PartyBookingReg"),
      Qa = [
        ca.TF_HIDING,
        ca.AS_CLOAKING,
        ca.RG_CHASEWALK,
        ca.GC_CLOAKINGEXCEED,
        ca.RA_CAMOUFLAGE,
        ca.NC_STEALTHFIELD,
        ca.SC_SHADOWFORM,
        ca.SC_INVISIBILITY,
        ca.KO_YAMIKUMO,
        ca.LG_OVERBRAND_BRANDISH,
        ca.LG_OVERBRAND_PLUSATK,
        ca.WM_REVERBERATION_MELEE,
        ca.WM_REVERBERATION_MAGIC,
        ca.WL_TETRAVORTEX_FIRE,
        ca.WL_TETRAVORTEX_WATER,
        ca.WL_TETRAVORTEX_WIND,
        ca.WL_TETRAVORTEX_GROUND,
        ca.WL_SUMMON_ATK_FIRE,
        ca.WL_SUMMON_ATK_WIND,
        ca.WL_SUMMON_ATK_WATER,
        ca.WL_SUMMON_ATK_GROUND,
      ],
      Ha = [
        ca.TK_STORMKICK,
        ca.TK_DOWNKICK,
        ca.TK_TURNKICK,
        ca.TK_COUNTER,
        ca.TK_JUMPKICK,
        ca.SR_RAMPAGEBLASTER,
      ];
    return function () {
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY, b);
      Y.hookPacket(ba.ZC.NOTIFY_ACTENTRY, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY_NPC, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY2, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY2, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY2, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY3, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY3, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY3, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY4, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY4, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY4, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY5, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY5, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY5, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY6, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY6, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY6, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY7, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY7, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY7, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY8, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY8, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY8, b);
      Y.hookPacket(ba.ZC.NOTIFY_STANDENTRY9, b);
      Y.hookPacket(ba.ZC.NOTIFY_NEWENTRY9, b);
      Y.hookPacket(ba.ZC.NOTIFY_MOVEENTRY9, b);
      Y.hookPacket(ba.ZC.NOTIFY_VANISH, c);
      Y.hookPacket(ba.ZC.NOTIFY_MOVE, d);
      Y.hookPacket(ba.ZC.STOPMOVE, e);
      Y.hookPacket(ba.ZC.NOTIFY_ACT, k);
      Y.hookPacket(ba.ZC.NOTIFY_ACT2, k);
      Y.hookPacket(ba.ZC.NOTIFY_ACT3, k);
      Y.hookPacket(ba.ZC.NOTIFY_CHAT, g);
      Y.hookPacket(ba.ZC.SHOWSCRIPT, g);
      Y.hookPacket(ba.ZC.NPC_CHAT, t);
      Y.hookPacket(ba.ZC.ACK_REQNAME, f);
      Y.hookPacket(ba.ZC.ACK_REQNAME3, f);
      Y.hookPacket(ba.ZC.ACK_REQNAMEALL, f);
      Y.hookPacket(ba.ZC.ACK_REQNAMEALL2, f);
      Y.hookPacket(ba.ZC.GUILD_POSITION, l);
      Y.hookPacket(ba.ZC.CHANGE_DIRECTION, u);
      Y.hookPacket(ba.ZC.SPRITE_CHANGE, v);
      Y.hookPacket(ba.ZC.SPRITE_CHANGE2, v);
      Y.hookPacket(ba.ZC.NPCSPRITE_CHANGE, A);
      Y.hookPacket(ba.ZC.USE_SKILL, D);
      Y.hookPacket(ba.ZC.USE_SKILL2, D);
      Y.hookPacket(ba.ZC.NOTIFY_SKILL, y);
      Y.hookPacket(ba.ZC.NOTIFY_SKILL2, y);
      Y.hookPacket(ba.ZC.NOTIFY_SKILL_POSITION, y);
      Y.hookPacket(ba.ZC.SELECTCART, B);
      Y.hookPacket(ba.ZC.USESKILL_ACK, z);
      Y.hookPacket(ba.ZC.USESKILL_ACK2, z);
      Y.hookPacket(ba.ZC.USESKILL_ACK3, z);
      Y.hookPacket(ba.ZC.STATE_CHANGE, x);
      Y.hookPacket(ba.ZC.STATE_CHANGE3, x);
      Y.hookPacket(ba.ZC.MSG_STATE_CHANGE, I);
      Y.hookPacket(ba.ZC.MSG_STATE_CHANGE2, I);
      Y.hookPacket(ba.ZC.MSG_STATE_CHANGE3, I);
      Y.hookPacket(ba.ZC.MSG_STATE_CHANGE4, I);
      Y.hookPacket(ba.ZC.MSG_STATE_CHANGE5, I);
      Y.hookPacket(ba.ZC.STORE_ENTRY, N);
      Y.hookPacket(ba.ZC.DISAPPEAR_ENTRY, E);
      Y.hookPacket(ba.ZC.BUYING_STORE_ENTRY, N);
      Y.hookPacket(ba.ZC.DISAPPEAR_BUYING_STORE_ENTRY, E);
      Y.hookPacket(ba.ZC.ROOM_NEWENTRY, N);
      Y.hookPacket(ba.ZC.DESTROY_ROOM, E);
      Y.hookPacket(ba.ZC.SKILL_ENTRY, O);
      Y.hookPacket(ba.ZC.SKILL_ENTRY2, O);
      Y.hookPacket(ba.ZC.SKILL_ENTRY3, O);
      Y.hookPacket(ba.ZC.SKILL_ENTRY4, O);
      Y.hookPacket(ba.ZC.SKILL_ENTRY5, O);
      Y.hookPacket(ba.ZC.SKILL_DISAPPEAR, C);
      Y.hookPacket(ba.ZC.DISPEL, J);
      Y.hookPacket(ba.ZC.HIGHJUMP, m);
      Y.hookPacket(ba.ZC.FASTMOVE, h);
      Y.hookPacket(ba.ZC.RESURRECTION, q);
      Y.hookPacket(ba.ZC.EMOTION, r);
      Y.hookPacket(ba.ZC.NOTIFY_MONSTER_HP, n);
      Y.hookPacket(ba.ZC.QUEST_NOTIFY_EFFECT, p);
      Y.hookPacket(ba.ZC.BLADESTOP, G);
      Y.hookPacket(ba.ZC.NOTIFY_EXP, H);
      Y.hookPacket(ba.ZC.BOSS_INFO, K);
      Y.hookPacket(ba.ZC.MVP, P);
      Y.hookPacket(ba.ZC.MVP_GETTING_ITEM, M);
      Y.hookPacket(ba.ZC.SPIRITS, T);
      Y.hookPacket(ba.ZC.SPIRITS2, T);
      Y.hookPacket(ba.ZC.ACK_CHANGE_TITLE, ea);
      Y.hookPacket(ba.ZC.RS_CREATE_INSTANCE, W);
      Y.hookPacket(ba.ZC.RS_DEL_INSTANCE, da);
    };
  },
);
