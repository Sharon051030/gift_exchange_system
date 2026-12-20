import { NextResponse } from "next/server";
import { authorize, verifySameOrigin } from "@/lib/authorization";
import { saveGiftLayout } from "@/lib/event-repository";
import { isGiftLayout } from "@/lib/gift-layout";
import { enforceRateLimit } from "@/lib/rate-limit";

export async function PUT(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  }
  const access = await authorize(request.headers, ["admin", "host"]);
  if (!access.ok)
    return NextResponse.json(
      { message: access.message },
      { status: access.status },
    );
  const limited = await enforceRateLimit("layout-save", access.principal.id);
  if (!limited.success)
    return NextResponse.json(
      { message: limited.message },
      { status: limited.status },
    );

  const raw = await request.text();
  if (raw.length > 32_000)
    return NextResponse.json({ message: "排版資料過大。" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("pool" in body) ||
    !("total" in body) ||
    !("layout" in body)
  ) {
    return NextResponse.json(
      { message: "排版資料格式不正確。" },
      { status: 400 },
    );
  }
  const { pool, total, layout } = body;
  if (
    (pool !== "good" && pool !== "bad") ||
    typeof total !== "number" ||
    !Number.isInteger(total) ||
    total < 0 ||
    total > 50 ||
    (layout !== null &&
      (!isGiftLayout(layout) || layout.boxes.length !== total))
  ) {
    return NextResponse.json(
      { message: "請檢查格數、圖片比例、邊界及重疊的禮物。" },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(
      await saveGiftLayout(pool, total, layout, access.principal),
    );
  } catch (error) {
    if (error instanceof Error && error.message === "LAYOUT_COUNT_CHANGED") {
      return NextResponse.json(
        { message: "獎池格數已變更，請重新載入排版編輯器。" },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { message: "排版儲存失敗，請再試一次。" },
      { status: 500 },
    );
  }
}
