/* ESPRESSO MAN LOYALTY backend.
 * Server-side balance validation is authoritative for online synchronization.
 * Offline devices can still conflict; the server rejects redeems exceeding the
 * balance available when each operation is received.
 */
const SHOP_IDS = ["EM-01", "EM-02", "EM-03", "EM-04"];
const GUEST_HEADERS = ["guestId", "balance", "createdAt", "createdShop", "updatedAt"];
const OP_HEADERS = ["operationId", "guestId", "shopId", "deviceId", "staff", "type", "amount", "purchaseAmount", "createdAt"];

function sheetName_(base, shopId) {
  const id = String(shopId || "");
  if (!SHOP_IDS.includes(id)) throw new Error("invalid_shop");
  return base + "_Shared";
}

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  SHOP_IDS.forEach(shopId => {
    ensure_(ss, sheetName_("Guests", shopId), GUEST_HEADERS);
    ensure_(ss, sheetName_("Operations", shopId), OP_HEADERS);
  });
}

function ensure_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    const body = JSON.parse(e && e.postData && e.postData.contents || "{}");
    const savedKey = PropertiesService.getScriptProperties().getProperty("KEY_" + String(body.shopId || ""));
    if (!savedKey || !constantTimeEqual_(String(body.key || ""), savedKey)) {
      return out_({ error: "unauthorized" });
    }

    const shopId = String(body.shopId || "");
    if (!/^[0-9a-f-]{36}$/i.test(String(body.deviceId))) return out_({error:"invalid_device"});
    const guestSheetName = sheetName_("Guests", shopId);
    const opSheetName = sheetName_("Operations", shopId);
    setup();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const guests = ss.getSheetByName(guestSheetName);
    const opsSheet = ss.getSheetByName(opSheetName);

    const existingOps = readOps_(opsSheet);
    const priorRejected = new Set(readRejected_(ss,String(body.deviceId)).map(r=>r.id));
    const seenOperationIds = new Set(existingOps.map(op => op.id));
    const knownGuests = new Set(existingOps.filter(o=>o.type==="create").map(o=>o.guestId));
    const balances = {};
    existingOps.forEach(op => {
      balances[op.guestId] = (balances[op.guestId] || 0) +
        (op.type === "earn" ? op.amount : op.type === "redeem" ? -op.amount : 0);
    });

    const acceptedIds = [];
    const rejected = [];
    const incoming = Array.isArray(body.operations) ? body.operations.slice(0,200) : [];

    incoming.forEach(op => {
      const opId = String(op && op.id || "");
      if (!opId || seenOperationIds.has(opId) || priorRejected.has(opId)) return; // idempotent retry
      if (String(op.deviceId) !== String(body.deviceId)) return;
      const result = validateAndApply_(op, shopId, knownGuests, balances);
      if (!result.ok) {
        rejected.push({ id: opId, reason: result.reason });
        ensure_(ss,"Rejected_Shared",["id","deviceId","reason"]).appendRow([opId,String(body.deviceId),result.reason]);
        return;
      }

      const staff = safeCell_(op.staff || "");
      opsSheet.appendRow([
        opId, String(op.guestId), shopId, String(op.deviceId), staff,
        String(op.type), Number(op.amount), Number(op.purchaseAmount), String(op.createdAt)
      ]);
      seenOperationIds.add(opId);
      acceptedIds.push(opId);

      if (op.type === "create" && !knownGuests.has(String(op.guestId))) {
        guests.appendRow([String(op.guestId), 0, String(op.createdAt), shopId, String(op.createdAt)]);
        knownGuests.add(String(op.guestId));
        balances[String(op.guestId)] = 0;
      }
    });

    rebuildBalances_(guests, opsSheet);
    return out_({ acceptedIds: acceptedIds, rejected: rejected });
  } catch (err) {
    return out_({ error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function validateAndApply_(op, shopId, knownGuests, balances) {
  if (!op || typeof op !== "object") return { ok: false, reason: "invalid_operation" };
  const id = String(op.guestId || "");
  const deviceId = String(op.deviceId || "");
  const type = String(op.type || "");
  const amount = Number(op.amount);
  const purchase = Number(op.purchaseAmount);
  const createdAt = String(op.createdAt || "");

  if (!/^[0-9a-f-]{36}$/i.test(String(op.id || ""))) return { ok: false, reason: "invalid_operation_id" };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, reason: "invalid_guest_id" };
  if (String(op.shopId || "") !== shopId) return { ok: false, reason: "wrong_shop" };
  if (!deviceId || deviceId.length > 128) return { ok: false, reason: "invalid_device" };
  if (!createdAt || !Number.isFinite(Date.parse(createdAt))) return { ok: false, reason: "invalid_date" };
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(purchase) || purchase < 0 || purchase>100000 || Math.abs(amount*100-Math.round(amount*100))>0.00001 || Math.abs(purchase*100-Math.round(purchase*100))>0.00001) {
    return { ok: false, reason: "invalid_amount" };
  }
  if (!["create", "earn", "redeem"].includes(type)) return { ok: false, reason: "invalid_type" };

  if (type === "create") {
    if (amount !== 0 || purchase !== 0 || knownGuests.has(id)) return { ok: false, reason: "guest_already_exists_or_invalid_create" };
    balances[id] = 0;
    return { ok: true };
  }

  if (!knownGuests.has(id)) return { ok: false, reason: "guest_not_found" };

  if (type === "earn") {
    const expected = Math.ceil(Math.round(purchase * 100) / 20) / 100;
    if (purchase <= 0 || Math.abs(amount - expected) > 0.001) return { ok: false, reason: "invalid_earn_amount" };
    balances[id] = Math.round(((balances[id] || 0) + amount) * 100) / 100;
    return { ok: true };
  }

  // Authoritative server-side redemption checks. Both conditions must pass.
  const available = Math.round((balances[id] || 0) * 100) / 100;
  const maxByPurchase = Math.floor(Math.round(purchase * 100) / 2) / 100;
  if (purchase <= 0 || amount <= 0 || amount > maxByPurchase + 0.001) {
    return { ok: false, reason: "redeem_over_50_percent" };
  }
  if (amount > available + 0.001) return { ok: false, reason: "insufficient_balance" };
  balances[id] = Math.round((available - amount) * 100) / 100;
  return { ok: true };
}

function doGet(e) {
 const lock=LockService.getScriptLock();
  try {
 lock.waitLock(25000);
    const params = e && e.parameter || {};
    const action = String(params.action || "").toLowerCase();
    const shopId = String(params.shopId || "");
    const guestSheetName = sheetName_("Guests", shopId);
    const opSheetName = sheetName_("Operations", shopId);
    setup();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const guests = ss.getSheetByName(guestSheetName);
    const opsSheet = ss.getSheetByName(opSheetName);

    if (action === "guest") {
      const id = String(params.id || "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return out_({ error: "not_found" }, params.callback);
      if (!readOps_(opsSheet).some(o=>o.guestId===id && o.type==="create")) return out_({error:"not_found"},params.callback);
      const history = readOps_(opsSheet)
        .filter(op => op.guestId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const balance = history.reduce((sum, op) => sum +
        (op.type === "earn" ? op.amount : op.type === "redeem" ? -op.amount : 0), 0);
      return out_({ guest: { id: id, balance: money2_(balance), shopId: shopId }, operations: history.slice(0, 50).map(o=>({type:o.type,amount:o.amount,createdAt:o.createdAt})) }, params.callback);
    }

    const savedKey = PropertiesService.getScriptProperties().getProperty("KEY_" + shopId);
    if (!savedKey || !validProof_(params,savedKey)) {
      return out_({ error: "unauthorized" }, params.callback);
    }
    if (action !== "all") return out_({ error: "unknown_action" }, params.callback);

    rebuildBalances_(guests, opsSheet);
    const guestRows = readOps_(opsSheet).filter(o=>o.type==="create").map(o=>[o.guestId,0,o.createdAt,o.shopId,o.createdAt]);
    return out_({
      guests: guestRows.map(row => ({ id: String(row[0]), balance: Number(row[1]) || 0,
        createdAt: row[2], createdShop: row[3], lastUpdated: row[4] })),
      operations: readOps_(opsSheet), rejected: readRejected_(ss, String(params.deviceId || ""))
    }, params.callback);
  } catch (err) {
    return out_({ error: String(err && err.message || err) }, e && e.parameter && e.parameter.callback);
  } finally {try{lock.releaseLock();}catch(e){}}
}

function readGuestIds_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues().flat().filter(Boolean);
}

function readOps_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 9).getValues().map(row => ({
    id: String(row[0]), guestId: String(row[1]), shopId: String(row[2]),
    deviceId: String(row[3]), staff: String(row[4]), type: String(row[5]),
    amount: Number(row[6]) || 0, purchaseAmount: Number(row[7]) || 0,
    createdAt: row[8] instanceof Date ? row[8].toISOString() : String(row[8]), synced: true
  }));
}

function rebuildBalances_(guests, opsSheet) {
  const totals = {};
  readOps_(opsSheet).forEach(op => {
    totals[op.guestId] = (totals[op.guestId] || 0) +
      (op.type === "earn" ? op.amount : op.type === "redeem" ? -op.amount : 0);
  });
  if (guests.getLastRow() < 2) return;
  const values = guests.getRange(2, 1, guests.getLastRow() - 1, 5).getValues();
  values.forEach((row, index) => {
    guests.getRange(index + 2, 2).setValue(money2_(totals[String(row[0])] || 0));
  });
}

function findRow_(sheet, id) {
  if (sheet.getLastRow() < 2) return 0;
  const found = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1)
    .createTextFinder(id).matchEntireCell(true).findNext();
  return found ? found.getRow() : 0;
}

function money2_(value) { return Math.round((Number(value) + Number.EPSILON) * 100) / 100; }
function safeCell_(value) { return String(value).replace(/^[=+@-]/, "'"); }
function constantTimeEqual_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function out_(value, callback) {
  const payload = JSON.stringify(value);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + "(" + payload + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(payload).setMimeType(ContentService.MimeType.JSON);
}

function readRejected_(ss, deviceId) { const s=ss.getSheetByName("Rejected_Shared"); return !s||s.getLastRow()<2?[]:s.getRange(2,1,s.getLastRow()-1,3).getValues().filter(r=>String(r[1])===deviceId).map(r=>({id:String(r[0]),reason:String(r[2])})); }

function validProof_(p,key){const slot=Math.floor(Date.now()/60000);return [-1,0,1].some(d=>{const msg="read:"+p.shopId+":"+p.deviceId+":"+(slot+d);const sig=Utilities.computeHmacSha256Signature(msg,key).map(b=>(b&255).toString(16).padStart(2,"0")).join("");return constantTimeEqual_(String(p.proof||""),sig);});}
