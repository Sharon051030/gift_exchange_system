import {
  audit,
  createLocalEvent,
  localAdd,
  localConfirm,
  localDelete,
  localOverview,
  localPublicState,
  localRedraw,
  localReserve,
  localReset,
  localSetLayout,
  localStarter,
  makeBackup,
  validateBackup,
  type LocalEvent,
  type LocalParticipant,
} from "./browser-event";
import { isCompletedTear } from "./paper-tear";
import type { GiftPool } from "./draw-engine";
import type { GiftMaterial } from "./gift-layout";

type Profile = { id: string; name: string; salt: string; hash: string };
type Root = { profile: Profile | null; event: LocalEvent };
const DB_NAME = "christmas-mystery-gift-local-v1";
const SESSION_KEY = "cmg-host-unlock-v1";
let opening: Promise<IDBDatabase> | null = null;

function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("activity");
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        opening = null;
        reject(request.error ?? new Error("無法開啟本機資料庫。"));
      };
      request.onblocked = () => {
        opening = null;
        reject(new Error("請關閉其他正在更新資料庫的網站分頁。"));
      };
    });
  return opening;
}

// IndexedDB serializes read/write transactions across browser tabs. All state
// mutations are synchronous inside one transaction, including retractions.
async function transaction<T>(
  write: boolean,
  operation: (root: Root) => T,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("activity", write ? "readwrite" : "readonly"),
      store = tx.objectStore("activity"),
      request = store.get("root");
    let result: T;
    let failure: unknown;
    request.onsuccess = () => {
      try {
        const root = (request.result as Root | undefined) ?? {
          profile: null,
          event: createLocalEvent(),
        };
        result = operation(root);
        if (write) store.put(root, "root");
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () =>
      reject(
        failure ?? tx.error ?? new Error("本機資料儲存失敗，請檢查剩餘空間。"),
      );
    tx.onerror = () =>
      reject(failure ?? tx.error ?? new Error("本機資料庫操作失敗。"));
  });
}

const session = () => {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
};
const unlock = (id: string) => sessionStorage.setItem(SESSION_KEY, id);
export function logoutLocalHost() {
  sessionStorage.removeItem(SESSION_KEY);
}
function requireHost(root: Root) {
  if (!root.profile || session() !== root.profile.id)
    throw new Error("請先登入本機主持台。");
  return root.profile;
}

async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: Uint8Array.from(atob(salt), (c) => c.charCodeAt(0)),
      iterations: 310000,
    },
    key,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

export async function localHostInfo() {
  return transaction(false, (root) => ({
    exists: !!root.profile,
    name: root.profile?.name ?? "",
    id: root.profile?.id ?? "",
    unlocked: !!root.profile && session() === root.profile.id,
  }));
}
export async function setupLocalHost(
  eventName: string,
  name: string,
  password: string,
) {
  eventName = eventName.trim();
  name = name.trim();
  if (
    !eventName ||
    eventName.length > 120 ||
    !name ||
    name.length > 60 ||
    password.length < 4 ||
    password.length > 128
  )
    throw new Error("請輸入活動名稱、主持人名稱及至少 4 字元的密碼。");
  const salt = btoa(
    String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
  );
  const hash = await passwordHash(password, salt),
    profile = { id: crypto.randomUUID(), name, salt, hash };
  await transaction(true, (root) => {
    if (root.profile) throw new Error("此瀏覽器已建立主持人，請先登入。");
    root.profile = profile;
    root.event.name = eventName;
    root.event.updatedAt = new Date().toISOString();
  });
  unlock(profile.id);
}
export async function loginLocalHost(password: string) {
  const profile = await transaction(false, (root) => root.profile);
  if (!profile || (await passwordHash(password, profile.salt)) !== profile.hash)
    throw new Error("主持人密碼不正確。");
  unlock(profile.id);
}
export async function changeLocalPassword(current: string, next: string) {
  if (next.length < 4 || next.length > 128)
    throw new Error("新密碼至少需要 4 字元。");
  const profile = await transaction(false, (root) => requireHost(root));
  if ((await passwordHash(current, profile.salt)) !== profile.hash)
    throw new Error("原密碼不正確。");
  const salt = btoa(
      String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
    ),
    hash = await passwordHash(next, salt),
    replacement = { ...profile, id: crypto.randomUUID(), salt, hash };
  await transaction(true, (root) => {
    if (requireHost(root).id !== profile.id)
      throw new Error("主持人設定已變更，請重新登入。");
    root.profile = replacement;
  });
  unlock(replacement.id);
}

export async function exportLocalBackup() {
  return transaction(false, (root) => {
    requireHost(root);
    return makeBackup(root.event);
  });
}
export async function importLocalBackup(input: unknown) {
  const event = validateBackup(input);
  return transaction(true, (root) => {
    const host = requireHost(root);
    for (const pool of ["good", "bad"] as const) {
      event.pools[pool].version =
        Math.max(root.event.pools[pool].version, event.pools[pool].version) + 1;
    }
    audit(event, host.name, "匯入活動備份", event.name, "已在本機還原活動資料");
    root.event = event;
    return {
      good: event.pools.good.participants.length,
      bad: event.pools.bad.participants.length,
    };
  });
}

async function prepareLocalImage(file: File, maxDimension: number) {
  if (
    !file.size ||
    file.size > 20 * 1024 * 1024 ||
    !(
      /image\/(jpeg|png|webp)/.test(file.type) ||
      /\.(jpe?g|png|webp)$/i.test(file.name)
    )
  )
    throw new Error("請選擇有效的 JPG、PNG 或 WebP 照片（最多 20 MB）。");
  const bitmap = await createImageBitmap(file);
  try {
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width * bitmap.height > 60_000_000
    )
      throw new Error("照片解析度過大。");
    const scale = Math.min(
        1,
        maxDimension / Math.max(bitmap.width, bitmap.height),
      ),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("無法處理照片。");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return {
      image: canvas.toDataURL("image/webp", 0.84),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    bitmap.close();
  }
}

export async function prepareLocalPhoto(file: File) {
  return (await prepareLocalImage(file, 800)).image;
}

export async function addLocalMaterials(files: File[]) {
  const images: Omit<GiftMaterial, "id">[] = [];
  const failed: string[] = [];
  for (const file of files) {
    try {
      const image = await prepareLocalImage(file, 1600);
      if (
        image.width / image.height < 0.1 ||
        image.width / image.height > 10 ||
        !image.image.startsWith("data:image/webp;base64,")
      )
        throw new Error("圖片比例不支援");
      images.push({ ...image, name: file.name.slice(0, 120) });
    } catch {
      failed.push(file.name);
    }
  }
  return transaction(true, (root) => {
    const host = requireHost(root);
    const materials = (root.event.materials ??= []);
    if (materials.length + images.length > 100)
      throw new Error("最多可儲存 100 張包裝素材。");
    for (const image of images) {
      let id: number;
      do {
        id = 10 + crypto.getRandomValues(new Uint32Array(1))[0];
      } while (materials.some((material) => material.id === id));
      materials.push({ ...image, id });
    }
    if (images.length)
      audit(
        root.event,
        host.name,
        "新增禮物包裝",
        root.event.name,
        `新增 ${images.length} 張素材`,
      );
    return { materials, failed, count: images.length };
  });
}

export async function deleteLocalMaterial(id: number) {
  return transaction(true, (root) => {
    const host = requireHost(root);
    const material = root.event.materials?.find((m) => m.id === id);
    if (!material) throw new Error("素材已不存在。");
    if (
      [root.event.pools.good, root.event.pools.bad].some((p) =>
        p.layout?.boxes.some((b) => b.cover === id),
      )
    )
      throw new Error("此素材仍用於已儲存的排版，請先替換並儲存排版。");
    root.event.materials = root.event.materials!.filter((m) => m.id !== id);
    audit(
      root.event,
      host.name,
      "刪除禮物包裝",
      root.event.name,
      material.name,
    );
    return root.event.materials;
  });
}

function newParticipant(
  name: string,
  photoData: string,
  id = `p-${crypto.randomUUID()}`,
): LocalParticipant {
  name = name.trim();
  if (!name || name.length > 60) throw new Error("參加者姓名必須為 1–60 字。");
  return {
    id,
    name,
    initials: Array.from(name).slice(0, 2).join(""),
    avatarTone: 0,
    message: "",
    photoData,
  };
}

export async function bulkAddLocalParticipants(pool: GiftPool, files: File[]) {
  const people: LocalParticipant[] = [],
    failed: string[] = [];
  for (const file of files) {
    try {
      const name = file.name.replace(/\.[^.]+$/, "");
      people.push(newParticipant(name, await prepareLocalPhoto(file)));
    } catch {
      failed.push(file.name);
    }
  }
  const result = await transaction(true, (root) =>
    localAdd(root.event, pool, people, requireHost(root).name),
  );
  return { ...result, failed };
}
export async function editLocalParticipant(
  pool: GiftPool,
  id: string,
  name: string,
  file?: File,
) {
  name = name.trim();
  if (!name || name.length > 60) throw new Error("參加者姓名必須為 1–60 字。");
  const photo = file ? await prepareLocalPhoto(file) : null;
  return transaction(true, (root) => {
    const host = requireHost(root),
      p = root.event.pools[pool],
      person = p.participants.find((p) => p.id === id);
    if (!person) throw new Error("參加者已不存在。");
    person.name = name;
    person.initials = Array.from(name).slice(0, 2).join("");
    if (photo) person.photoData = photo;
    p.version++;
    audit(root.event, host.name, "修改參加者", pool, name);
  });
}

function validPool(value: unknown): GiftPool {
  if (value !== "good" && value !== "bad") throw new Error("獎池不正確。");
  return value;
}

export async function browserActivityRequest(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    init.signal?.throwIfAborted();
    const parsed = new URL(url, "http://local.invalid"),
      path = parsed.pathname,
      method = init.method ?? "GET";
    if (path === "/api/admin/participants" && method === "POST") {
      if (!(init.body instanceof FormData))
        throw new Error("參加者資料格式不正確。");
      const body = init.body,
        name = body.get("name"),
        file = body.get("photo"),
        pool = validPool(body.get("pool"));
      if (typeof name !== "string" || !(file instanceof File))
        throw new Error("請選擇姓名與照片。");
      const photo = await prepareLocalPhoto(file),
        person = newParticipant(
          name,
          photo,
          `p-${String(body.get("requestId") ?? crypto.randomUUID())}`,
        );
      const result = await transaction(true, (root) =>
        localAdd(root.event, pool, [person], requireHost(root).name),
      );
      return Response.json({ name: person.name, nextRound: result.nextRound });
    }
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    const write = method !== "GET";
    const data = await transaction(write, (root) => {
      const e = root.event,
        admin = path.startsWith("/api/admin/") || path === "/api/event/pause",
        actor = admin
          ? requireHost(root).name
          : root.profile && session() === root.profile.id
            ? root.profile.name
            : "本機抽獎者";
      if (path === "/api/event/state" && method === "GET")
        return localPublicState(e, validPool(parsed.searchParams.get("pool")));
      if (path === "/api/admin/overview" && method === "GET")
        return localOverview(e);
      if (path === "/api/event/starter" && method === "POST")
        return localStarter(
          e,
          validPool(body.pool),
          body.expectedVersion,
          actor,
        );
      if (path === "/api/draws" && method === "POST") {
        const pool = validPool(body.pool),
          slot = Number(body.slotNumber);
        if (body.stage === "reserve")
          return localReserve(e, pool, slot, body.expectedVersion);
        if (
          body.stage === "confirm" &&
          typeof body.reservationId === "string" &&
          isCompletedTear(body.cells)
        )
          return localConfirm(e, pool, slot, body.reservationId, actor);
        throw new Error("拆封尚未達到確認門檻。");
      }
      if (
        path === "/api/event/pause" &&
        method === "POST" &&
        typeof body.paused === "boolean"
      ) {
        e.paused = body.paused;
        audit(
          e,
          actor,
          e.paused ? "暫停活動" : "恢復活動",
          e.name,
          e.paused ? "已暫停" : "進行中",
        );
        return { paused: e.paused };
      }
      if (path === "/api/admin/participants" && method === "DELETE")
        return localDelete(
          e,
          validPool(parsed.searchParams.get("pool")),
          parsed.searchParams.get("id") ?? "",
          actor,
        );
      if (path === "/api/admin/reset" && method === "POST")
        return localReset(e, body.confirmation, actor);
      if (path === "/api/admin/redraw" && method === "POST")
        return localRedraw(
          e,
          validPool(body.pool),
          body.expectedVersion,
          body.drawId,
          body.expectedReservedSlot,
          actor,
        );
      if (path === "/api/admin/gift-layout" && method === "PUT")
        return localSetLayout(
          e,
          validPool(body.pool),
          body.total,
          body.layout,
          actor,
        );
      throw new Error("本機操作不存在。");
    });
    init.signal?.throwIfAborted();
    return Response.json(data);
  } catch (error) {
    if (init.signal?.aborted) throw init.signal.reason;
    return Response.json(
      {
        message: error instanceof Error ? error.message : "本機資料操作失敗。",
      },
      { status: 409 },
    );
  }
}
