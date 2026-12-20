import { type NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { getPrincipal, verifySameOrigin } from "@/lib/authorization";
import {
  executePersistentDraw,
  getPublicState,
  reserveDraw,
} from "@/lib/event-repository";
import { enforceRateLimit } from "@/lib/rate-limit";
import { drawIdPattern } from "@/lib/draw-public";
import { isCompletedTear } from "@/lib/paper-tear";

const errorMap: Record<string, { status: number; message: string }> = {
  EVENT_PAUSED: { status: 409, message: "活動目前暫停，恢復後再繼續。" },
  CHAIN_COMPLETE: { status: 409, message: "這個獎池已完成接棒循環。" },
  STARTER_NOT_DRAWN: { status: 409, message: "請先抽出起始收禮人。" },
  INVALID_SLOT: { status: 400, message: "格子編號不正確。" },
  SLOT_ALREADY_OPENED: { status: 409, message: "這一格已經揭曉，請選其他格。" },
  IDEMPOTENCY_KEY_REUSED: { status: 409, message: "請求代碼與原操作不一致。" },
  NO_LEGAL_PROVIDER: { status: 409, message: "目前沒有可完成接棒的合法結果。" },
  STALE_TURN: { status: 409, message: "接棒已更新，請重新選擇禮物。" },
  SLOT_RESERVED: {
    status: 409,
    message: "這一輪已保留另一格，請回到原格繼續拆封。",
  },
};

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request))
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { message: "抽獎資料格式不正確。" },
      { status: 400 },
    );
  }
  const pool = "pool" in body ? body.pool : null;
  const slotNumber = "slotNumber" in body ? body.slotNumber : null;
  const stage = "stage" in body ? body.stage : null;
  const reservationId = "reservationId" in body ? body.reservationId : null;
  const expectedVersion =
    "expectedVersion" in body ? body.expectedVersion : null;
  if (
    (pool !== "good" && pool !== "bad") ||
    typeof slotNumber !== "number" ||
    !Number.isSafeInteger(slotNumber) ||
    slotNumber < 1 ||
    (stage !== "reserve" && stage !== "confirm")
  ) {
    return NextResponse.json({ message: "抽獎欄位不完整。" }, { status: 400 });
  }
  const reserveVersion =
    typeof expectedVersion === "string" && /^\d{1,19}$/.test(expectedVersion)
      ? expectedVersion
      : null;
  const confirmId =
    typeof reservationId === "string" && drawIdPattern.test(reservationId)
      ? reservationId
      : null;
  if (stage === "reserve" && !reserveVersion)
    return NextResponse.json({ message: "抽獎欄位不完整。" }, { status: 400 });
  if (
    stage === "confirm" &&
    (!confirmId || !isCompletedTear("cells" in body ? body.cells : null))
  ) {
    return NextResponse.json(
      { message: "拆封尚未達到確認門檻。" },
      { status: 400 },
    );
  }

  try {
    // The quota follows the shared event, even when visitors have no account or cookie.
    const limited = await enforceRateLimit(
      stage === "reserve" ? "reserve" : "draw",
      "public-event",
    );
    if (!limited.success) {
      return NextResponse.json(
        { message: limited.message },
        {
          status: limited.status,
          headers: limited.retryAfter
            ? { "Retry-After": String(limited.retryAfter) }
            : undefined,
        },
      );
    }
    const headers = { "Cache-Control": "no-store" };
    if (stage === "reserve") {
      return NextResponse.json(
        {
          reservation: await reserveDraw({
            pool,
            slotNumber,
            expectedVersion: reserveVersion!,
          }),
        },
        { headers },
      );
    }
    const principal = getSessionCookie(request)
      ? await getPrincipal(request.headers)
      : null;
    await executePersistentDraw(
      {
        pool,
        slotNumber,
        reservationId: confirmId!,
      },
      principal ?? { id: "public-guest", name: "公開抽獎訪客" },
    );
    return NextResponse.json(
      { state: await getPublicState(pool) },
      { headers },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    const mapped =
      errorMap[code] ??
      (code === "EVENT_NOT_CONFIGURED"
        ? {
            status: 503,
            message: "活動資料庫尚未完成初始化。",
          }
        : {
            status: 500,
            message: "目前無法確認驚喜，請保留此格並重試。",
          });
    return NextResponse.json(
      { message: mapped.message, ...(mapped.status === 409 ? { code } : {}) },
      { status: mapped.status },
    );
  }
}
