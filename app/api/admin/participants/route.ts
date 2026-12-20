import { NextResponse } from "next/server";
import sharp from "sharp";
import { authorize, verifySameOrigin } from "@/lib/authorization";
import { addParticipant, deleteParticipant } from "@/lib/event-repository";
import { enforceRateLimit } from "@/lib/rate-limit";

const maxPhotoBytes = 3 * 1024 * 1024;
const maxRequestBytes = maxPhotoBytes + 16 * 1024;
const photoTypes = new Set(["jpeg", "png", "webp"]);

export async function DELETE(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  }
  const access = await authorize(request.headers, ["admin", "host"]);
  if (!access.ok) {
    return NextResponse.json(
      { message: access.message },
      { status: access.status },
    );
  }
  const limited = await enforceRateLimit(
    "participant-delete",
    access.principal.id,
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
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const pool = params.get("pool");
  if (
    !id ||
    !/^p-(?:\d{2}|[a-f0-9-]{36})$/.test(id) ||
    (pool !== "good" && pool !== "bad")
  ) {
    return NextResponse.json(
      { message: "參加者編號或獎池無效。" },
      { status: 400 },
    );
  }
  try {
    return NextResponse.json(
      await deleteParticipant(id, pool, access.principal),
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    switch (error instanceof Error ? error.message : "UNKNOWN") {
      case "PARTICIPANT_NOT_FOUND":
        return NextResponse.json(
          { message: "參加者已不存在，請更新名單。" },
          { status: 404 },
        );
      case "DRAW_ALREADY_STARTED":
        return NextResponse.json(
          { message: "此獎池已有抽獎或拆封紀錄，暫時無法移除參加者。" },
          { status: 409 },
        );
      default:
        return NextResponse.json(
          { message: "無法刪除參加者，請稍後重試。" },
          { status: 503 },
        );
    }
  }
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request)) {
    return NextResponse.json(
      { message: "請求來源無法驗證。" },
      { status: 403 },
    );
  }
  const access = await authorize(request.headers, ["admin", "host"]);
  if (!access.ok) {
    return NextResponse.json(
      { message: access.message },
      { status: access.status },
    );
  }
  const limited = await enforceRateLimit(
    "participant-add",
    access.principal.id,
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

  let incomingBytes = 0;
  const body = request.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        incomingBytes += chunk.byteLength;
        if (incomingBytes > maxRequestBytes)
          controller.error(new Error("PHOTO_TOO_LARGE"));
        else controller.enqueue(chunk);
      },
    }),
  );
  const fields = await new Response(body, { headers: request.headers })
    .formData()
    .catch(() => null);
  if (incomingBytes > maxRequestBytes) {
    return NextResponse.json(
      { message: "照片大小不可超過 3 MB。" },
      { status: 413 },
    );
  }
  const submittedName = fields?.get("name");
  const name = typeof submittedName === "string" ? submittedName.trim() : "";
  const requestId = fields?.get("requestId");
  const pool = fields?.get("pool");
  const file = fields?.get("photo");
  if (
    !name ||
    (pool !== "good" && pool !== "bad") ||
    name.length > 60 ||
    typeof requestId !== "string" ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId) ||
    !(file instanceof File) ||
    !file.size ||
    fields?.getAll("photo").length !== 1
  ) {
    return NextResponse.json(
      { message: "請選擇獎池、輸入姓名（最多 60 字）並選取一張照片。" },
      { status: 400 },
    );
  }
  if (file.size > maxPhotoBytes) {
    return NextResponse.json(
      { message: "照片大小不可超過 3 MB。" },
      { status: 413 },
    );
  }

  let photo: Buffer;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), {
      limitInputPixels: 32_000_000,
    });
    const { format } = await image.metadata();
    if (!format || !photoTypes.has(format))
      throw new Error("UNSUPPORTED_PHOTO");
    photo = await image
      .autoOrient()
      .resize({
        width: 800,
        height: 800,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 84 })
      .toBuffer();
  } catch {
    return NextResponse.json(
      { message: "無法讀取照片，請使用有效的 JPG、PNG 或 WebP。" },
      { status: 400 },
    );
  }

  try {
    const result = await addParticipant(
      { id: `p-${requestId}`, name, photo, pool },
      access.principal,
    );
    return NextResponse.json(result, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { message: "目前無法新增參加者，請保留表單並重試。" },
      { status: 503 },
    );
  }
}
