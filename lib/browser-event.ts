import {
  advanceChain,
  legalProviderIds,
  chooseProviderId,
  type ChainSession,
  type GiftPool,
} from "./draw-engine";
import type { Participant, DrawResult } from "./event-types";
import type { PublicDrawState } from "./draw-public";
import {
  isGiftLayout,
  type GiftLayout,
  type GiftMaterial,
} from "./gift-layout";

export const POOLS = ["good", "bad"] as const;
export const poolLabel = (pool: GiftPool) =>
  pool === "good" ? "好禮物" : "壞禮物";
export type LocalParticipant = Participant & { photoData: string | null };
export type LocalDraw = {
  id: string;
  slotNumber: number;
  drawerId: string;
  providerId: string;
  createdAt: string;
  reservationId: string;
};
export type LocalReservation = {
  id: string;
  slotNumber: number;
  drawerId: string;
  providerId: string;
  count: number;
  redrawOf: string | null;
};
export type LocalPool = {
  participants: LocalParticipant[];
  pendingRemovalIds?: string[];
  startId: string | null;
  currentId: string | null;
  complete: boolean;
  version: number;
  draws: LocalDraw[];
  reservation: LocalReservation | null;
  layout: GiftLayout | null;
};
export type LocalAudit = {
  id: string;
  createdAt: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
  outcome: string;
};
export type LocalEvent = {
  name: string;
  materials?: GiftMaterial[];
  paused: boolean;
  updatedAt: string;
  pools: Record<GiftPool, LocalPool>;
  audit: LocalAudit[];
};
export type LocalBackup = {
  format: "christmas-mystery-gift";
  version: 1;
  event: LocalEvent;
};

export function createLocalEvent(name = "Christmas Mystery Gift"): LocalEvent {
  const pool = (): LocalPool => ({
    participants: [],
    startId: null,
    currentId: null,
    complete: false,
    version: 0,
    draws: [],
    reservation: null,
    layout: null,
  });
  return {
    name,
    paused: false,
    updatedAt: new Date().toISOString(),
    pools: { good: pool(), bad: pool() },
    audit: [],
  };
}

export function secureIndex(length: number) {
  if (length < 1) throw new Error("沒有可抽選的人員。");
  const limit = Math.floor(2 ** 32 / length) * length;
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % length;
}

function participant(p: LocalPool, id: string | null) {
  return p.participants.find((person) => person.id === id);
}

function displayPerson(person: LocalParticipant): Participant {
  const { photoData, ...data } = person;
  return { ...data, hasPhoto: !!photoData, photoUrl: photoData };
}

function requiredPerson(p: LocalPool, id: string) {
  const person = participant(p, id);
  if (!person) throw new Error("參加者資料不完整。");
  return person;
}

function total(p: LocalPool) {
  return p.complete
    ? p.draws.length
    : (p.reservation?.count ?? p.participants.length);
}

function chain(
  p: LocalPool,
  currentId = p.currentId,
  draws = p.draws,
): ChainSession {
  if (!p.startId || !currentId) throw new Error("請先抽起始人。");
  return {
    startParticipantId: p.startId,
    currentParticipantId: currentId,
    completedDrawerIds: draws.map((d) => d.drawerId),
    complete: false,
  };
}

export function audit(
  e: LocalEvent,
  actor: string,
  action: string,
  target: string,
  detail: string,
) {
  e.updatedAt = new Date().toISOString();
  e.audit.unshift({
    id: crypto.randomUUID(),
    createdAt: e.updatedAt,
    actor,
    action,
    target,
    detail,
    outcome: "成功",
  });
}

function versionCheck(p: LocalPool, expected: unknown) {
  if (String(p.version) !== expected)
    throw new Error("接棒已更新，請重新選擇禮物。");
}

export function localPublicState(
  e: LocalEvent,
  pool: GiftPool,
): PublicDrawState {
  const p = e.pools[pool];
  return {
    eventName: e.name,
    paused: e.paused,
    pool,
    total: total(p),
    openedCount: p.draws.length,
    remaining: total(p) - p.draws.length,
    complete: p.complete,
    eventComplete: e.pools.good.complete && e.pools.bad.complete,
    starterDrawn: !!p.startId,
    currentRecipientName: participant(p, p.currentId)?.name ?? null,
    version: String(p.version),
    reservedSlot: p.reservation?.slotNumber ?? null,
    manualLayout: p.layout,
    materials: e.materials ?? [],
    opened: p.draws.map((d) => ({
      slotNumber: d.slotNumber,
      photoUrl: requiredPerson(p, d.providerId).photoData,
    })),
  };
}

function alternatives(p: LocalPool) {
  const last = p.draws.at(-1);
  if (!last || p.complete || p.reservation?.redrawOf) return [];
  return legalProviderIds(
    p.participants.map((person) => person.id),
    chain(p, last.drawerId, p.draws.slice(0, -1)),
  ).filter((id) => id !== last.providerId);
}

export function localOverview(e: LocalEvent) {
  const summaries = POOLS.map((pool) => {
    const p = e.pools[pool];
    const opened: DrawResult[] = p.draws.map((d, index) => ({
      id: d.id,
      pool,
      sequence: index + 1,
      slotNumber: d.slotNumber,
      drawer: displayPerson(requiredPerson(p, d.drawerId)),
      provider: displayPerson(requiredPerson(p, d.providerId)),
      createdAt: d.createdAt,
    }));
    // The control panel needs names, not a second copy of every photo in draw history.
    for (const d of opened) {
      delete d.drawer.photoUrl;
      delete d.provider.photoUrl;
    }
    return {
      ...localPublicState(e, pool),
      opened,
      currentDrawer: participant(p, p.currentId)
        ? displayPerson(requiredPerson(p, p.currentId!))
        : null,
      completedDrawerIds: p.draws.map((d) => d.drawerId),
      startParticipantId: p.startId,
      canRedraw: alternatives(p).length > 0,
      redrawPending: !!p.reservation?.redrawOf,
    };
  });
  const rows = (pool: GiftPool) => {
    const p = e.pools[pool];
    return p.participants.map((person) => ({
      ...displayPerson(person),
      attendance: p.pendingRemovalIds?.includes(person.id)
        ? "重置後移除"
        : "已到場",
      drawStatus: p.draws.some((d) => d.drawerId === person.id)
        ? "已完成"
        : p.complete
          ? "下一輪"
          : p.currentId === person.id
            ? "目前接棒"
            : "待抽",
      giftStatus: p.draws.some((d) => d.providerId === person.id)
        ? "已分配"
        : p.complete
          ? "下一輪"
          : "已到場",
    }));
  };
  const gifts = POOLS.flatMap((pool) =>
    e.pools[pool].participants.map((person, index) => {
      const p = e.pools[pool],
        d = p.draws.find((d) => d.providerId === person.id);
      const provider = displayPerson(person);
      delete provider.photoUrl;
      return {
        id: `${pool}-${person.id}`,
        pool,
        inventoryNumber: `${pool === "good" ? "G" : "B"}-${String(index + 1).padStart(3, "0")}`,
        provider,
        inventoryStatus: "已到場",
        assignmentStatus: d ? "已分配" : p.complete ? "下一輪" : "待分配",
        slotNumber: d?.slotNumber ?? null,
        drawerName: d ? requiredPerson(p, d.drawerId).name : null,
      };
    }),
  );
  return {
    event: {
      name: e.name,
      status: e.paused ? "已暫停" : "進行中",
      rulesVersion: "本機版",
      participantCount: new Set(
        POOLS.flatMap((pool) => e.pools[pool].participants.map((p) => p.id)),
      ).size,
      updatedAt: e.updatedAt,
    },
    paused: e.paused,
    pools: { good: summaries[0], bad: summaries[1] },
    participants: { good: rows("good"), bad: rows("bad") },
    gifts,
    auditLogs: e.audit.slice(0, 200),
    health: {
      blockingIssues: POOLS.filter(
        (pool) => e.pools[pool].participants.length < 2,
      ).map((pool) => `${poolLabel(pool)}獎池至少需要兩位參加者`),
      warnings: [],
      connection: "本機",
      pendingCorrections: 0,
      absentParticipants: 0,
      missingGifts: 0,
    },
    viewerRole: "admin",
  };
}

export function localStarter(
  e: LocalEvent,
  pool: GiftPool,
  expected: unknown,
  actor: string,
) {
  const p = e.pools[pool];
  if (p.startId)
    return {
      startingName: requiredPerson(p, p.startId).name,
      state: localPublicState(e, pool),
    };
  versionCheck(p, expected);
  if (e.paused) throw new Error("活動目前暫停。");
  if (p.participants.length < 2)
    throw new Error("交換禮物至少需要兩位參加者。");
  const starter = p.participants[secureIndex(p.participants.length)];
  p.startId = p.currentId = starter.id;
  p.version++;
  audit(e, actor, "抽出起始收禮人", poolLabel(pool), starter.name);
  return { startingName: starter.name, state: localPublicState(e, pool) };
}

function reservationResult(p: LocalPool, r: LocalReservation) {
  return {
    id: r.id,
    slotNumber: r.slotNumber,
    photoUrl: requiredPerson(p, r.providerId).photoData,
  };
}

export function localReserve(
  e: LocalEvent,
  pool: GiftPool,
  slot: number,
  expected: unknown,
) {
  const p = e.pools[pool];
  versionCheck(p, expected);
  if (e.paused || p.complete || !p.startId)
    throw new Error("目前無法進行抽獎。");
  if (p.reservation) {
    if (p.reservation.slotNumber !== slot)
      throw new Error("這一輪已保留另一格，請繼續原格拆封。");
    return { reservation: reservationResult(p, p.reservation) };
  }
  if (
    !Number.isSafeInteger(slot) ||
    slot < 1 ||
    slot > p.participants.length ||
    p.draws.some((d) => d.slotNumber === slot)
  )
    throw new Error("格子已揭曉或無效。");
  const c = chain(p);
  const providerId = chooseProviderId(
    p.participants.map((person) => person.id),
    c,
    secureIndex,
  );
  p.reservation = {
    id: crypto.randomUUID(),
    slotNumber: slot,
    drawerId: c.currentParticipantId,
    providerId,
    count: p.participants.length,
    redrawOf: null,
  };
  return { reservation: reservationResult(p, p.reservation) };
}

export function localConfirm(
  e: LocalEvent,
  pool: GiftPool,
  slot: number,
  id: string,
  actor: string,
) {
  const p = e.pools[pool],
    existing = p.draws.find((d) => d.reservationId === id);
  if (existing) {
    if (existing.slotNumber !== slot)
      throw new Error("請求代碼與原操作不一致。");
    return { state: localPublicState(e, pool) };
  }
  const r = p.reservation;
  if (
    e.paused ||
    !r ||
    r.id !== id ||
    r.slotNumber !== slot ||
    r.drawerId !== p.currentId
  )
    throw new Error("接棒已更新，請重新選擇禮物。");
  const next = advanceChain(
    p.participants.slice(0, r.count).map((person) => person.id),
    chain(p),
    r.providerId,
  );
  p.draws.push({
    id: crypto.randomUUID(),
    slotNumber: slot,
    drawerId: r.drawerId,
    providerId: r.providerId,
    createdAt: new Date().toISOString(),
    reservationId: id,
  });
  p.currentId = next.currentParticipantId;
  p.complete = next.complete;
  p.reservation = null;
  p.version++;
  audit(
    e,
    actor,
    "建立有效抽獎",
    `${poolLabel(pool)} #${slot}`,
    `${requiredPerson(p, r.drawerId).name} → ${requiredPerson(p, r.providerId).name}`,
  );
  return { state: localPublicState(e, pool) };
}

export function localRedraw(
  e: LocalEvent,
  pool: GiftPool,
  expected: unknown,
  drawId: unknown,
  expectedSlot: unknown,
  actor: string,
) {
  const p = e.pools[pool],
    last = p.draws.at(-1);
  versionCheck(p, expected);
  if (
    !last ||
    last.id !== drawId ||
    (p.reservation?.slotNumber ?? null) !== expectedSlot
  )
    throw new Error("抽獎進度已更新，請重新確認。");
  const candidates = alternatives(p);
  if (!candidates.length)
    throw new Error("上一筆沒有其他合法人選，或重抽尚未完成。");
  const providerId = candidates[secureIndex(candidates.length)];
  p.draws.pop();
  p.currentId = last.drawerId;
  p.complete = false;
  p.version++;
  p.reservation = {
    id: crypto.randomUUID(),
    slotNumber: last.slotNumber,
    drawerId: last.drawerId,
    providerId,
    count: p.participants.length,
    redrawOf: last.id,
  };
  const recipientName = requiredPerson(p, last.drawerId).name;
  audit(
    e,
    actor,
    "重抽上一筆",
    `${poolLabel(pool)} #${last.slotNumber}`,
    `撤銷 ${recipientName} → ${requiredPerson(p, last.providerId).name}，重新保留原格`,
  );
  return { slotNumber: last.slotNumber, recipientName };
}

export function localAdd(
  e: LocalEvent,
  pool: GiftPool,
  people: LocalParticipant[],
  actor: string,
) {
  const p = e.pools[pool],
    nextRound =
      p.complete || !!(p.reservation && p.reservation.providerId === p.startId);
  const fresh = people.filter(
    (person) => !p.participants.some((other) => other.id === person.id),
  );
  if (!fresh.length) return { count: 0, nextRound };
  p.participants.push(...fresh);
  p.version++;
  audit(
    e,
    actor,
    "新增參加者",
    poolLabel(pool),
    `已加入 ${fresh.length} 人${nextRound ? "，下一輪納入" : ""}`,
  );
  return { count: fresh.length, nextRound };
}

export function localDelete(
  e: LocalEvent,
  pool: GiftPool,
  id: string,
  actor: string,
) {
  const p = e.pools[pool];
  const person = requiredPerson(p, id);
  if (p.draws.length || p.reservation) {
    const pending = (p.pendingRemovalIds ??= []);
    if (!pending.includes(id)) {
      pending.push(id);
      audit(e, actor, "排定移除參加者", poolLabel(pool), person.name);
    }
    return { name: person.name, pendingReset: true };
  }
  p.participants = p.participants.filter((person) => person.id !== id);
  if (p.pendingRemovalIds) {
    p.pendingRemovalIds = p.pendingRemovalIds.filter(
      (pendingId) => pendingId !== id,
    );
  }
  if (p.startId === id || p.currentId === id || p.participants.length < 2) {
    p.startId = p.currentId = null;
  }
  p.version++;
  audit(e, actor, "移除參加者", poolLabel(pool), person.name);
  return { name: person.name, pendingReset: false };
}

export function localReset(
  e: LocalEvent,
  confirmation: unknown,
  actor: string,
) {
  if (confirmation !== e.name) throw new Error("活動名稱不相符。");
  let clearedDraws = 0;
  for (const pool of POOLS) {
    const p = e.pools[pool];
    clearedDraws += p.draws.length;
    p.draws = [];
    p.reservation = null;
    p.startId = p.currentId = null;
    p.complete = false;
    if (p.pendingRemovalIds?.length) {
      const pending = new Set(p.pendingRemovalIds);
      p.participants = p.participants.filter(
        (person) => !pending.has(person.id),
      );
      delete p.pendingRemovalIds;
    }
    p.version++;
  }
  e.paused = false;
  audit(e, actor, "重置活動", e.name, `清除 ${clearedDraws} 筆抽獎結果`);
  return { eventName: e.name, clearedDraws };
}

export function localSetLayout(
  e: LocalEvent,
  pool: GiftPool,
  expected: unknown,
  layout: unknown,
  actor: string,
) {
  const p = e.pools[pool];
  if (expected !== total(p)) throw new Error("獎池格數已變更，請重新載入。");
  if (
    layout !== null &&
    (!isGiftLayout(layout, e.materials) || layout.boxes.length !== total(p))
  )
    throw new Error("請檢查格數、長寬比與重疊位置。");
  p.layout = layout;
  audit(
    e,
    actor,
    "更新禮物排版",
    poolLabel(pool),
    layout ? "已儲存手動排版" : "已恢復自動排版",
  );
  return { manualLayout: layout };
}

export function makeBackup(event: LocalEvent): LocalBackup {
  return { format: "christmas-mystery-gift", version: 1, event };
}

// Imported photos must be embedded image bytes. Never accept a remote URL from
// a backup file, because rendering it could contact a third party.
export function validateBackup(input: unknown): LocalEvent {
  if (
    !input ||
    typeof input !== "object" ||
    !("format" in input) ||
    input.format !== "christmas-mystery-gift" ||
    !("version" in input) ||
    input.version !== 1 ||
    !("event" in input)
  )
    throw new Error("無法辨識活動備份檔。");
  const e = input.event as LocalEvent;
  if (
    !e ||
    typeof e.name !== "string" ||
    !e.name.trim() ||
    e.name.length > 120 ||
    typeof e.paused !== "boolean" ||
    !e.pools ||
    !Array.isArray(e.audit) ||
    typeof e.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(e.updatedAt))
  )
    throw new Error("備份活動資料不完整。");
  if (e.materials !== undefined) {
    if (
      !Array.isArray(e.materials) ||
      e.materials.length > 100 ||
      new Set(e.materials.map((m) => m?.id)).size !== e.materials.length ||
      e.materials.some(
        (m) =>
          !m ||
          !Number.isSafeInteger(m.id) ||
          m.id < 10 ||
          typeof m.name !== "string" ||
          !m.name.trim() ||
          m.name.length > 120 ||
          !Number.isInteger(m.width) ||
          !Number.isInteger(m.height) ||
          m.width < 1 ||
          m.height < 1 ||
          m.width > 1600 ||
          m.height > 1600 ||
          typeof m.image !== "string" ||
          !/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(m.image),
      )
    )
      throw new Error("備份包裝素材資料無效。");
  }
  for (const pool of POOLS) {
    const p = e.pools[pool];
    if (
      !p ||
      !Array.isArray(p.participants) ||
      !Array.isArray(p.draws) ||
      typeof p.complete !== "boolean" ||
      !Number.isSafeInteger(p.version) ||
      p.version < 0 ||
      (p.layout !== null && !isGiftLayout(p.layout, e.materials))
    )
      throw new Error("備份獎池資料無效。");
    const ids = new Set<string>();
    for (const person of p.participants) {
      if (
        !person ||
        typeof person.id !== "string" ||
        ids.has(person.id) ||
        typeof person.name !== "string" ||
        !person.name.trim() ||
        person.name.length > 60 ||
        typeof person.initials !== "string" ||
        typeof person.message !== "string" ||
        !Number.isInteger(person.avatarTone) ||
        person.avatarTone < 0 ||
        person.avatarTone > 5 ||
        (person.photoData !== null &&
          (typeof person.photoData !== "string" ||
            !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(
              person.photoData,
            )))
      )
        throw new Error("備份包含無效的姓名或照片。");
      ids.add(person.id);
    }
    if (
      p.pendingRemovalIds !== undefined &&
      (!Array.isArray(p.pendingRemovalIds) ||
        p.pendingRemovalIds.some((id) => !ids.has(id)) ||
        new Set(p.pendingRemovalIds).size !== p.pendingRemovalIds.length)
    )
      throw new Error("備份待移除參加者資料無效。");
    if (
      (p.startId === null) !== (p.currentId === null) ||
      (p.startId !== null && (!ids.has(p.startId) || !ids.has(p.currentId!)))
    )
      throw new Error("備份起始人資料無效。");
    const slots = new Set<number>(),
      drawers = new Set<string>(),
      providers = new Set<string>(),
      drawIds = new Set<string>(),
      reservationIds = new Set<string>();
    let current = p.startId;
    for (const d of p.draws) {
      if (
        !d ||
        typeof d.id !== "string" ||
        drawIds.has(d.id) ||
        typeof d.reservationId !== "string" ||
        reservationIds.has(d.reservationId) ||
        d.drawerId !== current ||
        !ids.has(d.drawerId) ||
        !ids.has(d.providerId) ||
        d.drawerId === d.providerId ||
        drawers.has(d.drawerId) ||
        providers.has(d.providerId) ||
        !Number.isSafeInteger(d.slotNumber) ||
        d.slotNumber < 1 ||
        d.slotNumber > p.participants.length ||
        slots.has(d.slotNumber) ||
        !Number.isFinite(Date.parse(d.createdAt))
      )
        throw new Error("備份接棒紀錄無效。");
      drawIds.add(d.id);
      reservationIds.add(d.reservationId);
      slots.add(d.slotNumber);
      drawers.add(d.drawerId);
      providers.add(d.providerId);
      current = d.providerId;
    }
    if (
      current !== p.currentId ||
      p.complete !== (p.draws.length > 0 && current === p.startId)
    )
      throw new Error("備份接棒狀態不一致。");
    const r = p.reservation;
    if (
      r !== null &&
      (!r ||
        p.complete ||
        typeof r.id !== "string" ||
        reservationIds.has(r.id) ||
        r.drawerId !== p.currentId ||
        !ids.has(r.providerId) ||
        r.drawerId === r.providerId ||
        providers.has(r.providerId) ||
        !Number.isSafeInteger(r.count) ||
        r.count < 2 ||
        r.count > p.participants.length ||
        !Number.isSafeInteger(r.slotNumber) ||
        r.slotNumber < 1 ||
        r.slotNumber > r.count ||
        slots.has(r.slotNumber) ||
        (r.redrawOf !== null && typeof r.redrawOf !== "string"))
    )
      throw new Error("備份保留禮物資料無效。");
  }
  if (
    e.audit.some(
      (a) =>
        !a ||
        ![
          a.id,
          a.createdAt,
          a.actor,
          a.action,
          a.target,
          a.detail,
          a.outcome,
        ].every((v) => typeof v === "string") ||
        !Number.isFinite(Date.parse(a.createdAt)),
    )
  )
    throw new Error("備份稽核紀錄無效。");
  return e;
}
