import { NextResponse } from "next/server";
import { authorize, verifySameOrigin } from "@/lib/authorization";
import { redrawLastGift } from "@/lib/event-repository";
import { enforceRateLimit } from "@/lib/rate-limit";

export async function POST(request: Request) {
  if (!verifySameOrigin(request))
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  const access = await authorize(request.headers, ["admin", "host"]);
  if (!access.ok)
    return NextResponse.json(
      { message: access.message },
      { status: access.status },
    );
  const body: unknown = await request.json().catch(() => null);
  if (
    !body ||
    typeof body !== "object" ||
    !("pool" in body) ||
    !("drawId" in body) ||
    !("expectedVersion" in body) ||
    !("expectedReservedSlot" in body)
  )
    return NextResponse.json({ message: "重抽資料不完整。" }, { status: 400 });
  const { pool, drawId, expectedVersion, expectedReservedSlot } = body;
  if (
    (pool !== "good" && pool !== "bad") ||
    typeof drawId !== "string" ||
    drawId.length < 1 ||
    drawId.length > 100 ||
    typeof expectedVersion !== "string" ||
    !/^\d{1,19}$/.test(expectedVersion) ||
    (expectedReservedSlot !== null &&
      (typeof expectedReservedSlot !== "number" ||
        !Number.isSafeInteger(expectedReservedSlot) ||
        expectedReservedSlot < 1))
  )
    return NextResponse.json(
      { message: "重抽資料格式不正確。" },
      { status: 400 },
    );

  try {
    const limited = await enforceRateLimit("redraw", access.principal.id);
    if (!limited.success)
      return NextResponse.json(
        { message: limited.message },
        { status: limited.status },
      );
    return NextResponse.json(
      await redrawLastGift(
        { pool, drawId, expectedVersion, expectedReservedSlot },
        access.principal,
      ),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN";
    if (code === "STALE_TURN")
      return NextResponse.json(
        { message: "抽獎進度已變更，請更新資料後重新確認。" },
        { status: 409 },
      );
    if (code === "NO_ALTERNATIVE_PROVIDER")
      return NextResponse.json(
        { message: "上一筆已無其他合法人選，無法進行重抽。" },
        { status: 409 },
      );
    if (code === "REDRAW_PENDING")
      return NextResponse.json(
        { message: "請先完成正在重抽的禮物。" },
        { status: 409 },
      );
    return NextResponse.json(
      { message: "重抽暫時無法執行，請更新資料確認目前狀態。" },
      { status: 503 },
    );
  }
}
