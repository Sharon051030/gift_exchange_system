import { type NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { getPrincipal, verifySameOrigin } from "@/lib/authorization";
import { drawStartingRecipient, getPublicState } from "@/lib/event-repository";
import { enforceRateLimit } from "@/lib/rate-limit";

const conflicts: Record<string, string> = {
  EVENT_PAUSED: "活動目前暫停，恢復後再抽起始人。",
  STALE_TURN: "活動名單已更新，請重新載入再抽起始人。",
  NO_LEGAL_PROVIDER: "交換禮物至少需要兩位參加者。",
};

export async function POST(request: NextRequest) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  }
  const input: unknown = await request.json().catch(() => null);
  if (
    !input ||
    typeof input !== "object" ||
    !("pool" in input) ||
    !("expectedVersion" in input) ||
    (input.pool !== "good" && input.pool !== "bad") ||
    typeof input.expectedVersion !== "string" ||
    !/^\d{1,19}$/.test(input.expectedVersion)
  ) {
    return NextResponse.json(
      { message: "抽起始人資料格式不正確。" },
      { status: 400 },
    );
  }
  try {
    const limited = await enforceRateLimit("starter", "public-event");
    if (!limited.success)
      return NextResponse.json(
        { message: limited.message },
        { status: limited.status },
      );
    const principal = getSessionCookie(request)
      ? await getPrincipal(request.headers)
      : null;
    const result = await drawStartingRecipient(
      { pool: input.pool, expectedVersion: input.expectedVersion },
      principal ?? { id: "public-guest", name: "公開抽獎訪客" },
    );
    const state = await getPublicState(input.pool);
    if (!state.starterDrawn) throw new Error("STALE_TURN");
    return NextResponse.json(
      { startingName: result.name, state },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    if (conflicts[code])
      return NextResponse.json(
        { code, message: conflicts[code] },
        { status: 409 },
      );
    return NextResponse.json(
      { message: "暫時無法抽出起始人，請重試。" },
      { status: 503 },
    );
  }
}
