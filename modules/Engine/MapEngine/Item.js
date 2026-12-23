define(
  "Engine/MapEngine/Item",
  "require Utils/jquery DB/DBManager Renderer/EffectManager DB/Items/EquipmentLocation Network/NetworkManager Network/PacketStructure Renderer/ItemObject Renderer/Map/Altitude Engine/SessionStorage DB/Items/ItemEffect UI/Components/ChatBox/ChatBox UI/Components/ItemObtain/ItemObtain UI/Components/ItemSelection/ItemSelection UI/Components/Inventory/Inventory UI/Components/Equipment/Equipment UI/Components/Storage/Storage UI/Components/OnPushCart/OnPushCart UI/Components/ItemInfo/ItemInfo UI/Components/RefineUI/RefineUI UI/Components/ShortCut/ShortCut Preferences/Controls".split(
    " ",
  ),
  function (a) {
    function b(a) {
      var b = a.xPos - 0.5 + a.subX / 12,
        c = a.yPos - 0.5 + a.subY / 12,
        d = P.getCellHeight(b, c);
      K.add(a.ITAID, a.ITID, a.IsIdentified, a.count, b, c, d);
    }
    function c(a) {
      var b = a.xPos - 0.5 + a.subX / 12,
        c = a.yPos - 0.5 + a.subY / 12,
        d = P.getCellHeight(b, c) + 5;
      K.add(a.ITAID, a.ITID, a.IsIdentified, a.count, b, c, d, a.canShowEffect);
    }
    function d(a) {
      da.setBound(a.index);
    }
    function e(a) {
      K.remove(a.ITAID);
    }
    function m(a) {
      if (0 !== a.result) R.addText(N.getMessage(53), R.TYPE.ERROR);
      else {
        Q.append();
        Q.set(a);
        var b = N.getItemInfo(a.ITID);
        R.addText(
          N.getMessage(153)
            .replace(
              "%s",
              a.IsIdentified ? N.getItemName(a) : b.unidentifiedDiSPlayName,
            )
            .replace("%d", a.count),
          R.TYPE.BLUE,
        );
        W.addItem(a);
      }
    }
    function h(a) {
      W.setItems(a.itemInfo || a.ItemInfo);
    }
    function r(a) {
      switch (a.type) {
        case 0:
          W.setItems(a.itemInfo || a.ItemInfo);
          break;
        case 1:
          T.setItems(a.itemInfo || a.ItemInfo);
          break;
        case 2:
          pa = pa.concat(a.ItemInfo || a.itemInfo);
      }
    }
    function q(a) {
      T.setItems(a.itemInfo || a.ItemInfo);
    }
    function k(a) {
      W.removeItem(a.Index, a.count || a.Count || 0);
    }
    function g(a) {
      W.removeItem(a.index, a.count || a.Count || 0);
    }
    function t(a) {
      if (a.result) {
        var b = da.unEquip(a.index, a.wearLocation);
        if (b) {
          b.WearState = 0;
          var c = N.getItemInfo(b.ITID);
          R.addText(
            c.identifiedDiSPlayName + " " + N.getMessage(171),
            R.TYPE.ERROR,
          );
          a.wearLocation & F.AMMO || W.addItem(b);
        }
      }
    }
    function l(a) {
      if (1 == a.result) {
        var b = W.removeItem(a.index, 1),
          c = N.getItemInfo(b.ITID);
        da.equip(b, a.wearLocation);
        R.addText(
          c.identifiedDiSPlayName + " " + N.getMessage(170),
          R.TYPE.BLUE,
        );
      } else R.addText(N.getMessage(372), R.TYPE.ERROR);
    }
    function f(a) {
      da.ShowOEquip(a);
    }
    function n(a) {
      (a.hasOwnProperty("AID") && M.Entity.GID !== a.AID) ||
        !a.result ||
        W.updateItem(a.index, a.count);
      a.result && E.spamItem(a.id, a.AID, null, null, null);
    }
    function p(a) {
      da.setEquipConfig(a.bOpenEquipmentWin);
      R.addText(
        N.getMessage(1358 + (a.bOpenEquipmentWin ? 1 : 0)),
        R.TYPE.INFO,
      );
    }
    function u(a) {
      a = W.getItemByIndex(a.index);
      da.equip(a, F.AMMO);
    }
    function v(a) {
      if (a.ITIDList.length) {
        var b = W.getItemByIndex(fa);
        ea.append();
        ea.setList(a.ITIDList);
        ea.setTitle(
          N.getMessage(522) +
            "(" +
            N.getItemInfo(b.ITID).identifiedDiSPlayName +
            ")",
        );
        ea.onIndexSelected = function (a) {
          if (0 <= a) {
            var b = new H.CZ.REQ_ITEMCOMPOSITION();
            b.cardIndex = fa;
            b.equipIndex = a;
            G.sendPacket(b);
          }
          fa = null;
        };
      }
    }
    function A(a) {
      switch (a.result) {
        case 0:
          var b = W.removeItem(a.equipIndex, 1);
          a = W.removeItem(a.cardIndex, 1);
          if (b) {
            for (var c = 0; 4 > c; ++c)
              if (!b.slot["card" + (c + 1)]) {
                b.slot["card" + (c + 1)] = a.ITID;
                break;
              }
            W.addItem(b);
          }
      }
    }
    function D(a) {
      var b = W.removeItem(a.itemIndex, 1);
      b && ((b.RefiningLevel = a.RefiningLevel), W.addItem(b));
      switch (a.result) {
        case 0:
          ca.ui && ca.ui.is(":visible") && ca.setStep(4);
          break;
        case 1:
          R.addText("\u7cbe\u70bc\u5931\u8d25", R.TYPE.INFO);
          ca.ui && ca.ui.is(":visible") && ca.setStep(6);
          break;
        case 2:
          R.addText(
            "\u7cbe\u70bc\u5931\u8d25\uff0c\u6389\u6bb5\u4e86",
            R.TYPE.INFO,
          );
          ca.ui && ca.ui.is(":visible") && ca.setStep(7);
          break;
        case 3:
          R.addText(
            "\u7cbe\u70bc\u5931\u8d25\uff0c\u5e78\u597d\u9632\u7206\u4fdd\u4f4f\u4e86\u88c5\u5907",
            R.TYPE.INFO,
          );
          ca.ui && ca.ui.is(":visible") && ca.setStep(7);
          break;
        case 4:
          (R.addText(
            "\u7cbe\u70bc\u5931\u8d25\uff0c\u5e78\u597d\u88c5\u5907\u6ca1\u635f\u574f",
            R.TYPE.INFO,
          ),
            ca.ui && ca.ui.is(":visible") && ca.setStep(7));
      }
    }
    function B(a) {
      0 == a.result
        ? R.addText("\u4fee\u7406\u6210\u529f", R.TYPE.PUBLIC)
        : R.addText("\u4fee\u7406\u5931\u8d25", R.TYPE.PUBLIC);
    }
    function O(a) {
      var b = N.getItemInfo(a.ITID);
      R.addText(
        b.identifiedDiSPlayName +
          " \u9053\u5177\u7684\u4f7f\u7528\u65f6\u95f4\u6240\u5269\uff1a" +
          Math.ceil(a.RemainSecond / 60) +
          "\u5206\u949f",
        R.TYPE.PRIVATE,
      );
    }
    function C(a) {
      var b = { GID: 0, CName: "" };
      b.GID = a.GID;
      b.CName = a.CName;
      W.updateInfos(b);
    }
    function y(a) {
      x("#Storage").is(":visible") || U.append();
      U.setItemInfo(a.curCount, a.maxCount);
      U.setItems(pa);
      pa = [];
    }
    function z(a) {
      pa = pa.concat(a.ItemInfo || a.itemInfo);
    }
    function J(a) {
      U.addItem(x.extend({}, a));
    }
    function I(a) {
      U.removeItem(a.index, a.count);
    }
    function L() {
      U.remove();
    }
    var x = a("Utils/jquery"),
      N = a("DB/DBManager"),
      E = a("Renderer/EffectManager"),
      F = a("DB/Items/EquipmentLocation"),
      G = a("Network/NetworkManager"),
      H = a("Network/PacketStructure"),
      K = a("Renderer/ItemObject"),
      P = a("Renderer/Map/Altitude"),
      M = a("Engine/SessionStorage");
    a("DB/Items/ItemEffect");
    var R = a("UI/Components/ChatBox/ChatBox"),
      Q = a("UI/Components/ItemObtain/ItemObtain"),
      ea = a("UI/Components/ItemSelection/ItemSelection"),
      T = a("UI/Components/OnPushCart/OnPushCart"),
      W = a("UI/Components/Inventory/Inventory"),
      da = a("UI/Components/Equipment/Equipment"),
      U = a("UI/Components/Storage/Storage");
    a("UI/Components/ItemInfo/ItemInfo");
    var ca = a("UI/Components/RefineUI/RefineUI");
    a("UI/Components/ShortCut/ShortCut");
    a("Preferences/Controls");
    var pa = [],
      fa;
    W.onUseCard = function (a) {
      fa = a;
      var b = new H.CZ.REQ_ITEMCOMPOSITION_LIST();
      b.cardIndex = a;
      G.sendPacket(b);
    };
    U.onClosePressed = function () {
      var a = new H.CZ.CLOSE_STORE();
      G.sendPacket(a);
      U.remove();
    };
    U.reqAddItem = function (a, b) {
      if (!(0 >= b)) {
        var c = new H.CZ.MOVE_ITEM_FROM_BODY_TO_STORE();
        c.index = a;
        c.count = b;
        G.sendPacket(c);
      }
    };
    U.reqAddItem1 = function (a, b) {
      if (!(0 >= b)) {
        var c = new H.CZ.MOVE_ITEM_FROM_CART_TO_STORE();
        c.index = a;
        c.count = b;
        G.sendPacket(c);
      }
    };
    U.reqRemoveItem = function (a, b) {
      if (!(0 >= b)) {
        var c = new H.CZ.MOVE_ITEM_FROM_STORE_TO_BODY();
        c.index = a;
        c.count = b;
        G.sendPacket(c);
      }
    };
    U.reqRemoveItem1 = function (a, b) {
      if (!(0 >= b)) {
        var c = new H.CZ.MOVE_ITEM_FROM_STORE_TO_CART();
        c.index = a;
        c.count = b;
        G.sendPacket(c);
      }
    };
    return function () {
      G.hookPacket(H.ZC.ITEM_ENTRY, b);
      G.hookPacket(H.ZC.ITEM_FALL_ENTRY, c);
      G.hookPacket(H.ZC.ITEM_FALL_ENTRY2, c);
      G.hookPacket(H.ZC.ITEM_FALL_ENTRY3, c);
      G.hookPacket(H.ZC.NOTIFY_BIND_ON_EQUIP, d);
      G.hookPacket(H.ZC.ITEM_DISAPPEAR, e);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK2, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK3, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK5, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK6, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK_V7, m);
      G.hookPacket(H.ZC.ITEM_PICKUP_ACK_V8, m);
      G.hookPacket(H.ZC.ITEM_THROW_ACK, k);
      G.hookPacket(H.ZC.NORMAL_ITEMLIST, h);
      G.hookPacket(H.ZC.NORMAL_ITEMLIST2, h);
      G.hookPacket(H.ZC.NORMAL_ITEMLIST3, h);
      G.hookPacket(H.ZC.NORMAL_ITEMLIST4, h);
      G.hookPacket(H.ZC.EQUIPMENT_ITEMLIST, h);
      G.hookPacket(H.ZC.EQUIPMENT_ITEMLIST2, h);
      G.hookPacket(H.ZC.EQUIPMENT_ITEMLIST3, h);
      G.hookPacket(H.ZC.EQUIPMENT_ITEMLIST4, h);
      G.hookPacket(H.ZC.EQUIPMENT_ITEMLIST5, h);
      G.hookPacket(H.ZC.CART_NORMAL_ITEMLIST4, q);
      G.hookPacket(H.ZC.CART_EQUIPMENT_ITEMLIST4, q);
      G.hookPacket(H.ZC.CART_EQUIPMENT_ITEMLIST5, q);
      G.hookPacket(H.ZC.REQ_TAKEOFF_EQUIP_ACK, t);
      G.hookPacket(H.ZC.REQ_TAKEOFF_EQUIP_ACK2, t);
      G.hookPacket(H.ZC.ACK_TAKEOFF_EQUIP_V5, t);
      G.hookPacket(H.ZC.REQ_WEAR_EQUIP_ACK, l);
      G.hookPacket(H.ZC.REQ_WEAR_EQUIP_ACK2, l);
      G.hookPacket(H.ZC.ACK_WEAR_EQUIP_V5, l);
      G.hookPacket(H.ZC.EQUIPWIN_MICROSCOPE_V5, f);
      G.hookPacket(H.ZC.EQUIPWIN_MICROSCOPE_V6, f);
      G.hookPacket(H.ZC.EQUIPWIN_MICROSCOPE3, f);
      G.hookPacket(H.ZC.DELETE_ITEM_FROM_BODY, k);
      G.hookPacket(H.ZC.USE_ITEM_ACK, n);
      G.hookPacket(H.ZC.USE_ITEM_ACK2, n);
      G.hookPacket(H.ZC.CONFIG_NOTIFY, p);
      G.hookPacket(H.ZC.EQUIP_ARROW, u);
      G.hookPacket(H.ZC.ITEMCOMPOSITION_LIST, v);
      G.hookPacket(H.ZC.ACK_ITEMCOMPOSITION, A);
      G.hookPacket(H.ZC.ACK_ITEMREFINING, D);
      G.hookPacket(H.ZC.ACK_ITEMREPAIR, B);
      G.hookPacket(H.ZC.ITEM_DELETE_BUYING_STORE, g);
      G.hookPacket(H.ZC.CASH_TIME_COUNTER, O);
      G.hookPacket(H.ZC.ACK_REQNAME_BYGID, C);
      G.hookPacket(H.ZC.ACK_REQNAME_BYGID2, C);
      G.hookPacket(H.ZC.STORE_NORMAL_ITEMLIST, z);
      G.hookPacket(H.ZC.STORE_NORMAL_ITEMLIST2, z);
      G.hookPacket(H.ZC.STORE_NORMAL_ITEMLIST3, z);
      G.hookPacket(H.ZC.STORE_NORMAL_ITEMLIST4, z);
      G.hookPacket(H.ZC.STORE_EQUIPMENT_ITEMLIST, z);
      G.hookPacket(H.ZC.STORE_EQUIPMENT_ITEMLIST2, z);
      G.hookPacket(H.ZC.STORE_EQUIPMENT_ITEMLIST3, z);
      G.hookPacket(H.ZC.STORE_EQUIPMENT_ITEMLIST4, z);
      G.hookPacket(H.ZC.STORE_EQUIPMENT_ITEMLIST5, z);
      G.hookPacket(H.ZC.NOTIFY_STOREITEM_COUNTINFO, y);
      G.hookPacket(H.ZC.ADD_ITEM_TO_STORE, J);
      G.hookPacket(H.ZC.ADD_ITEM_TO_STORE2, J);
      G.hookPacket(H.ZC.ADD_ITEM_TO_STORE3, J);
      G.hookPacket(H.ZC.ADD_ITEM_TO_STORE4, J);
      G.hookPacket(H.ZC.CLOSE_STORE, L);
      G.hookPacket(H.ZC.DELETE_ITEM_FROM_STORE, I);
      G.hookPacket(H.ZC.INVENTORY_ITEMLIST, r);
      G.hookPacket(H.ZC.INVENTORY_ITEMLIST_EQUIP, r);
    };
  },
);
