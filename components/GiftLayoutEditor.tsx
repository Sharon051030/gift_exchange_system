"use client";
import { activityFetch } from "@/lib/activity-client";

import Image from "next/image";
import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type DragEvent,
} from "react";
import type { GiftPool } from "@/lib/draw-engine";
import type { PublicDrawState } from "@/lib/draw-public";
import {
  automaticGiftLayout,
  beginGiftCrop,
  blankGiftLayout,
  cropImageStyle,
  DEFAULT_GIFT_CROP,
  editableGiftLayout,
  finishGiftCrop,
  giftCover,
  isGiftLayout,
  LAYOUT_WIDTH,
  MAX_LAYOUT_HEIGHT,
  MIN_TILE_SIZE,
  overlappingSlots,
  zoomGiftCropImage,
  type GiftCropDraft,
  type GiftLayout,
  type GiftLayoutBox,
} from "@/lib/gift-layout";
import { GiftCropOverlay } from "./GiftCropOverlay";
import { BROWSER_DATA_MODE } from "@/lib/data-mode";
import { addLocalMaterials, deleteLocalMaterial } from "@/lib/browser-storage";
import type { GiftMaterial } from "@/lib/gift-layout";

const MATERIAL_NAMES = [
  "綠色緞帶",
  "黑貓",
  "聖誕臘腸狗",
  "模糊人像",
  "藍底星星",
  "聖誕企鵝",
  "紫底雪花",
  "紅底聖誕樹",
  "倉鼠",
];
const MATERIAL_MIME = "application/x-gift-material";

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="layout-number-field">
      <span>{label}</span>
      <input
        type="number"
        step="1"
        value={draft ?? String(Math.round(value))}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft?.trim() && Number.isFinite(Number(draft)))
            onChange(Number(draft));
          setDraft(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function GiftLayoutEditor() {
  const [pool, setPool] = useState<GiftPool>("good");
  const [materials, setMaterials] = useState<GiftMaterial[]>([]);
  const [ready, setReady] = useState(!BROWSER_DATA_MODE);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!BROWSER_DATA_MODE) return;
    const controller = new AbortController();
    void activityFetch("/api/event/state?pool=good", {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("無法載入素材庫");
        const state = (await response.json()) as PublicDrawState;
        if (!controller.signal.aborted) {
          setMaterials(state.materials ?? []);
          setReady(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage("無法載入素材庫，請重新整理頁面。");
      });
    return () => controller.abort();
  }, []);

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await addLocalMaterials(files);
      setMaterials(result.materials);
      setMessage(
        `已新增 ${result.count} 張素材${result.failed.length ? `，無法讀取：${result.failed.join("、")}` : ""}。`,
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "上傳失敗。");
    } finally {
      setBusy(false);
    }
  }

  async function remove(material: GiftMaterial) {
    if (!window.confirm(`確定刪除包裝素材「${material.name}」？`)) return;
    setBusy(true);
    setMessage("");
    try {
      setMaterials(await deleteLocalMaterial(material.id));
      setMessage("已刪除素材。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "刪除失敗。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="admin-section-header">
        <div>
          <h1>禮物排版</h1>
          <p>
            從素材庫拖入禮物或雙擊新增素材，自由配置畫布。兩個獎池各自儲存。
          </p>
        </div>
        <div className="admin-pool-toggle" aria-label="選擇排版獎池">
          {(["good", "bad"] as const).map((value) => (
            <button
              type="button"
              key={value}
              className={pool === value ? "active" : ""}
              aria-pressed={pool === value}
              onClick={() => setPool(value)}
            >
              {value === "good" ? "好禮物" : "壞禮物"}
            </button>
          ))}
        </div>
      </header>
      {BROWSER_DATA_MODE && (
        <section className="layout-material-library" aria-label="包裝素材管理">
          <div className="layout-library-heading">
            <strong>自訂禮物包裝</strong>
            <span>上傳後可在素材庫使用，並依原始長寬比自動排列。</span>
          </div>
          <label className="text-action">
            上傳包裝圖片{" "}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={busy || !ready}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                void upload(files);
              }}
            />
          </label>
          <div className="layout-material-row">
            {materials.map((material) => (
              <div key={material.id} className="layout-material">
                <span className="layout-material-thumb">
                  <Image
                    src={material.image}
                    alt=""
                    fill
                    unoptimized
                    style={{ objectFit: "contain" }}
                  />
                </span>
                <span>{material.name}</span>
                <button
                  className="text-action"
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(material)}
                >
                  刪除素材
                </button>
              </div>
            ))}
          </div>
          {message && <p role="status">{message}</p>}
        </section>
      )}
      {ready && (
        <>
          <div hidden={pool !== "good"}>
            <PoolLayoutEditor pool="good" materials={materials} />
          </div>
          <div hidden={pool !== "bad"}>
            <PoolLayoutEditor pool="bad" materials={materials} />
          </div>
        </>
      )}
    </>
  );
}

type DragState = {
  index: number;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  scale: number;
  box: GiftLayoutBox;
};

function PoolLayoutEditor({
  pool,
  materials,
}: {
  pool: GiftPool;
  materials: GiftMaterial[];
}) {
  const [total, setTotal] = useState<number | null>(null);
  const [saved, setSaved] = useState<GiftLayout | null>(null);
  const [layout, setLayout] = useState<GiftLayout | null>(null);
  const [selected, setSelected] = useState(0);
  const [cropEdit, setCropEdit] = useState<{
    index: number;
    draft: GiftCropDraft;
  } | null>(null);
  const [draggingMaterial, setDraggingMaterial] = useState(false);
  const [snap, setSnap] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void activityFetch(`/api/event/state?pool=${pool}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("無法載入獎池排版。");
        const state = (await response.json()) as PublicDrawState;
        if (controller.signal.aborted) return;
        setTotal(state.total);
        const stored = state.manualLayout
          ? editableGiftLayout(state.manualLayout, state.materials)
          : null;
        setSaved(stored);
        setLayout(
          stored
            ? { ...stored, boxes: stored.boxes.slice(0, state.total) }
            : blankGiftLayout(),
        );
        setSelected(0);
        setError("");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("無法載入獎池排版，請重新載入。");
      });
    return () => controller.abort();
  }, [pool, reload]);

  const initial = useMemo(
    () =>
      total === null
        ? null
        : saved
          ? { ...saved, boxes: saved.boxes.slice(0, total) }
          : blankGiftLayout(),
    [saved, total],
  );
  const dirty =
    layout !== null && JSON.stringify(layout) !== JSON.stringify(initial);
  const overlaps = overlappingSlots(layout?.boxes ?? []);
  const selectedBox = layout?.boxes[selected];
  const selectedCover = giftCover(selected, selectedBox?.cover, materials);
  const matchesCount = saved?.boxes.length === total;

  function align(value: number) {
    return snap ? Math.round(value / 5) * 5 : value;
  }

  function changeBox(index: number, box: GiftLayoutBox) {
    setLayout(
      (previous) =>
        previous && {
          ...previous,
          boxes: previous.boxes.map((item, i) => (i === index ? box : item)),
        },
    );
    setNotice("");
  }

  function startCrop(index: number) {
    const box = layout?.boxes[index];
    if (!box || !giftCover(index, box.cover, materials).flexible || saving)
      return;
    setSelected(index);
    setCropEdit({ index, draft: beginGiftCrop(box, index) });
    setNotice("");
  }

  function applyCrop() {
    if (!cropEdit || !layout) return;
    changeBox(
      cropEdit.index,
      finishGiftCrop(layout.boxes[cropEdit.index], cropEdit.draft),
    );
    setCropEdit(null);
  }

  function moveBox(
    index: number,
    box: GiftLayoutBox,
    left: number,
    top: number,
  ) {
    if (!layout) return;
    changeBox(index, {
      ...box,
      left: clamp(left, 0, LAYOUT_WIDTH - box.width),
      top: clamp(top, 0, layout.height - box.height),
    });
  }

  function resizeBox(
    index: number,
    box: GiftLayoutBox,
    width: number,
    height: number,
  ) {
    if (!layout) return;
    const { ratio, flexible } = giftCover(index, box.cover, materials);
    const maxWidth = LAYOUT_WIDTH - box.left;
    const maxHeight = layout.height - box.top;
    if (flexible) {
      width = clamp(width, MIN_TILE_SIZE, maxWidth);
      height = clamp(height, MIN_TILE_SIZE, maxHeight);
    } else {
      width = clamp(
        width,
        Math.max(MIN_TILE_SIZE, MIN_TILE_SIZE * ratio),
        Math.min(maxWidth, maxHeight * ratio),
      );
      height = width / ratio;
    }
    changeBox(index, { ...box, width, height });
  }

  function beginDrag(
    event: PointerEvent<HTMLElement>,
    index: number,
    mode: DragState["mode"],
  ) {
    if (!layout || !canvasRef.current || saving || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelected(index);
    dragRef.current = {
      index,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      scale: LAYOUT_WIDTH / canvasRef.current.getBoundingClientRect().width,
      box: layout.boxes[index],
    };
  }

  function drag(event: PointerEvent<HTMLElement>) {
    const current = dragRef.current;
    if (!current || !event.currentTarget.hasPointerCapture(event.pointerId))
      return;
    const { box, index, mode, scale, startX, startY } = current;
    const dx = (event.clientX - startX) * scale;
    const dy = (event.clientY - startY) * scale;
    if (mode === "move") {
      moveBox(index, box, align(box.left + dx), align(box.top + dy));
    } else {
      const { ratio, flexible } = giftCover(index, box.cover, materials);
      const widthDelta =
        !flexible && Math.abs(dy * ratio) > Math.abs(dx) ? dy * ratio : dx;
      resizeBox(
        index,
        box,
        align(box.width + widthDelta),
        align(box.height + dy),
      );
    }
  }

  function endDrag() {
    dragRef.current = null;
  }

  function addMaterial(cover: number, at?: { x: number; y: number }) {
    if (!layout || total === null || saving || layout.boxes.length >= total)
      return;
    const { ratio } = giftCover(0, cover, materials);
    const width = Math.min(250, 250 * ratio);
    const height = width / ratio;
    const box: GiftLayoutBox = { cover, width, height, left: 0, top: 0 };
    let canvasHeight = Math.max(layout.height, height);
    if (at) {
      box.left = clamp(align(at.x - width / 2), 0, LAYOUT_WIDTH - width);
      box.top = clamp(align(at.y - height / 2), 0, canvasHeight - height);
    } else {
      // Find an open position on the existing canvas. Append another row if needed.
      let found = false;
      for (let y = 0; y + height <= canvasHeight && !found; y += 10) {
        for (let x = 0; x + width <= LAYOUT_WIDTH; x += 10) {
          const free = layout.boxes.every(
            (other) =>
              x + width + 10 <= other.left ||
              x >= other.left + other.width + 10 ||
              y + height + 10 <= other.top ||
              y >= other.top + other.height + 10,
          );
          if (free) {
            box.left = x;
            box.top = y;
            found = true;
            break;
          }
        }
      }
      if (!found) {
        box.top = Math.ceil(
          Math.max(
            0,
            ...layout.boxes.map((other) => other.top + other.height),
          ) + 10,
        );
        canvasHeight = Math.max(canvasHeight, box.top + height);
      }
    }
    if (canvasHeight > MAX_LAYOUT_HEIGHT) {
      setError("畫布空間不足，請先調整現有禮物位置。");
      return;
    }
    setLayout({ height: canvasHeight, boxes: [...layout.boxes, box] });
    setSelected(layout.boxes.length);
    setNotice("");
    setError("");
  }

  function dropMaterial(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDraggingMaterial(false);
    const cover = Number(event.dataTransfer.getData(MATERIAL_MIME));
    if (
      !Number.isInteger(cover) ||
      cover < 1 ||
      (cover > MATERIAL_NAMES.length &&
        !materials.some((material) => material.id === cover)) ||
      !canvasRef.current
    )
      return;
    const rect = canvasRef.current.getBoundingClientRect();
    const scale = LAYOUT_WIDTH / rect.width;
    addMaterial(cover, {
      x: (event.clientX - rect.left) * scale,
      y: (event.clientY - rect.top) * scale,
    });
  }

  function deleteSelected() {
    if (!layout || !selectedBox) return;
    setLayout({
      ...layout,
      boxes: layout.boxes.filter((_, index) => index !== selected),
    });
    setSelected(Math.max(0, Math.min(selected, layout.boxes.length - 2)));
    setNotice("");
  }

  async function save(next: GiftLayout | null) {
    if (total === null || saving) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const response = await activityFetch("/api/admin/gift-layout", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pool, total, layout: next }),
      });
      const payload = (await response.json()) as {
        manualLayout?: GiftLayout | null;
        message?: string;
      };
      if (!response.ok) throw new Error(payload.message ?? "儲存失敗。");
      setSaved(next);
      setLayout(next ?? blankGiftLayout());
      if (!next) setSelected(0);
      setNotice(
        next
          ? "已儲存並鎖定版面。重新整理抽獎舞台即可使用。"
          : "已恢復自動排版。",
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "儲存失敗。");
    } finally {
      setSaving(false);
    }
  }

  function reloadEditor() {
    if (dirty && !window.confirm("重新載入會放棄尚未儲存的調整，確定繼續？"))
      return;
    setTotal(null);
    setLayout(null);
    setNotice("");
    setError("");
    setReload((value) => value + 1);
  }

  if (!layout || total === null)
    return (
      <p role="status">
        {error || "載入獎池排版中……"}{" "}
        {error && (
          <button type="button" onClick={reloadEditor}>
            重試
          </button>
        )}
      </p>
    );

  const invalid =
    layout.boxes.length !== total || !isGiftLayout(layout, materials);
  const minHeight = Math.ceil(
    Math.max(120, ...layout.boxes.map((box) => box.top + box.height)),
  );
  return (
    <div
      className="layout-editor"
      onKeyDown={(event) => {
        if (cropEdit && event.key === "Escape") {
          event.preventDefault();
          setCropEdit(null);
        }
      }}
    >
      <div className="layout-toolbar" inert={!!cropEdit}>
        <div className="layout-status">
          <strong>
            已放置 {layout.boxes.length} / {total} 份禮物
          </strong>
          <span>
            {dirty
              ? "有未儲存的調整"
              : matchesCount
                ? "已使用手動排版"
                : saved
                  ? "格數已變更，目前使用自動排版"
                  : "目前使用自動排版"}
          </span>
        </div>
        <div className="layout-actions">
          <Link
            href={pool === "good" ? "/draw" : "/draw?pool=bad"}
            target="_blank"
            rel="noopener noreferrer"
          >
            開啟抽獎舞台 ↗
          </Link>
          <button type="button" disabled={saving} onClick={reloadEditor}>
            重新載入
          </button>
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => {
              setLayout(initial);
              setSelected(0);
              setNotice("");
            }}
          >
            復原未儲存調整
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setLayout(automaticGiftLayout(total, 620, materials));
              setSelected(0);
              setNotice("");
            }}
          >
            自動排列範例
          </button>
          <button
            type="button"
            disabled={saving || layout.boxes.length === 0}
            onClick={() => {
              setLayout({ ...layout, boxes: [] });
              setSelected(0);
              setNotice("");
            }}
          >
            清空畫布
          </button>
          <button
            type="button"
            disabled={saving || (!saved && !dirty)}
            onClick={() => {
              if (window.confirm("確定將本獎池恢復為自動排版？"))
                void save(null);
            }}
          >
            恢復自動模式
          </button>
          <button
            type="button"
            className="layout-save-button"
            disabled={saving || invalid || (matchesCount && !dirty)}
            onClick={() => void save(layout)}
          >
            {saving ? "儲存中…" : "儲存並鎖定"}
          </button>
        </div>
      </div>
      {notice && (
        <p className="layout-feedback" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="layout-feedback layout-feedback-error" role="alert">
          {error}
        </p>
      )}
      <div className="layout-inspector" inert={saving || !!cropEdit}>
        <div className="layout-canvas-options">
          <NumberField
            label="畫布高度"
            value={layout.height}
            onChange={(height) => {
              setLayout({
                ...layout,
                height: clamp(height, minHeight, MAX_LAYOUT_HEIGHT),
              });
              setNotice("");
            }}
          />
          <label className="layout-snap">
            <input
              type="checkbox"
              checked={snap}
              onChange={(event) => setSnap(event.target.checked)}
            />{" "}
            拖曳時吸附 5 px 網格
          </label>
          <span className="layout-units">
            以畫布寬 {LAYOUT_WIDTH} px 為基準
          </span>
        </div>
        {selectedBox && (
          <div className="layout-selection-options">
            <label className="layout-number-field">
              <span>禮物</span>
              <select
                value={selected}
                onChange={(event) => setSelected(Number(event.target.value))}
              >
                {layout.boxes.map((_, index) => (
                  <option key={index} value={index}>
                    第 {index + 1} 格
                  </option>
                ))}
              </select>
            </label>
            <NumberField
              label="左側 X"
              value={selectedBox.left}
              onChange={(left) =>
                moveBox(selected, selectedBox, left, selectedBox.top)
              }
            />
            <NumberField
              label="上方 Y"
              value={selectedBox.top}
              onChange={(top) =>
                moveBox(selected, selectedBox, selectedBox.left, top)
              }
            />
            <NumberField
              label="寬度"
              value={selectedBox.width}
              onChange={(width) =>
                resizeBox(selected, selectedBox, width, selectedBox.height)
              }
            />
            <NumberField
              label="高度"
              value={selectedBox.height}
              onChange={(height) =>
                resizeBox(
                  selected,
                  selectedBox,
                  selectedCover.flexible
                    ? selectedBox.width
                    : height * selectedCover.ratio,
                  height,
                )
              }
            />
            <span className="layout-ratio">
              {selectedCover.flexible
                ? "可裁切及調整長寬比"
                : "🔒 保留原圖長寬比"}
            </span>
            {selectedCover.flexible && (
              <button
                type="button"
                className="layout-inspector-button"
                onClick={() => startCrop(selected)}
              >
                裁切圖片
              </button>
            )}
            <button
              type="button"
              className="layout-inspector-button layout-delete"
              onClick={deleteSelected}
            >
              移除禮物
            </button>
          </div>
        )}
      </div>
      <div className="layout-editor-meta">
        <span>可用方向鍵微調位置，按住 Shift 移動 10 px。</span>
        {overlaps.size > 0 ? (
          <strong role="alert">
            有 {overlaps.size} 格重疊，移開後才能儲存。
          </strong>
        ) : layout.boxes.length !== total ? (
          <span>還需放置 {total - layout.boxes.length} 份禮物才能儲存。</span>
        ) : invalid ? (
          <strong role="alert">請檢查禮物尺寸。</strong>
        ) : (
          <span>所有禮物均在畫布內，無重疊。</span>
        )}
      </div>
      <section
        className="layout-material-library"
        inert={saving || !!cropEdit}
        aria-label="禮物素材庫"
      >
        <div className="layout-library-heading">
          <strong>素材庫</strong>
          <span>拖曳至畫布或雙擊新增，可重複使用素材</span>
        </div>
        <div className="layout-material-row">
          {[
            ...MATERIAL_NAMES.map((name, index) => ({ name, id: index + 1 })),
            ...materials,
          ].map(({ name, id: cover }) => {
            const { flexible, src } = giftCover(0, cover, materials);
            const full = layout.boxes.length >= total;
            return (
              <button
                type="button"
                key={cover}
                className="layout-material"
                disabled={full}
                draggable={!full}
                title={`${name}：拖曳或雙擊新增${flexible ? "，支援裁切" : ""}`}
                aria-label={`新增${name}${flexible ? "（可裁切）" : ""}`}
                onDoubleClick={() => addMaterial(cover)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    addMaterial(cover);
                  }
                }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(MATERIAL_MIME, String(cover));
                  event.dataTransfer.effectAllowed = "copy";
                  setDraggingMaterial(true);
                }}
                onDragEnd={() => setDraggingMaterial(false)}
              >
                <span className="layout-material-thumb">
                  <Image src={src} alt="" fill unoptimized draggable={false} />
                  {flexible && (
                    <span className="layout-material-crop" aria-hidden="true">
                      裁切
                    </span>
                  )}
                </span>
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      </section>
      <div
        className="layout-workspace"
        aria-label="禮物排版畫布"
        inert={saving}
      >
        {cropEdit && (
          <div className="gift-crop-toolbar" role="group" aria-label="裁切工具">
            <div>
              <strong>
                裁切禮物 {String(cropEdit.index + 1).padStart(2, "0")}
              </strong>
              <small>拖曳白色邊角裁切，拖曳圖片移動原圖。</small>
            </div>
            <span className="gift-crop-size">
              {Math.round(cropEdit.draft.frame.width)} ×{" "}
              {Math.round(cropEdit.draft.frame.height)} px
            </span>
            <div className="layout-actions gift-crop-actions">
              <button
                type="button"
                onClick={() =>
                  setCropEdit({
                    ...cropEdit,
                    draft: zoomGiftCropImage(cropEdit.draft, 1 / 1.2),
                  })
                }
                aria-label="縮小原圖"
              >
                −
              </button>
              <button
                type="button"
                onClick={() =>
                  setCropEdit({
                    ...cropEdit,
                    draft: zoomGiftCropImage(cropEdit.draft, 1.2),
                  })
                }
                aria-label="放大原圖"
              >
                ＋
              </button>
              <button
                type="button"
                onClick={() =>
                  setCropEdit({
                    ...cropEdit,
                    draft: beginGiftCrop(
                      layout.boxes[cropEdit.index],
                      cropEdit.index,
                    ),
                  })
                }
              >
                重設
              </button>
              <button type="button" onClick={() => setCropEdit(null)}>
                取消裁切
              </button>
              <button
                type="button"
                className="layout-save-button"
                onClick={applyCrop}
              >
                套用裁切
              </button>
            </div>
          </div>
        )}
        <div
          className={`layout-canvas${draggingMaterial ? " layout-canvas-dropping" : ""}`}
          ref={canvasRef}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes(MATERIAL_MIME)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={dropMaterial}
          style={{
            aspectRatio: `${LAYOUT_WIDTH} / ${Math.max(layout.height, 1)}`,
          }}
        >
          {layout.boxes.length === 0 && (
            <div className="layout-empty-canvas">
              <span aria-hidden="true">＋</span>
              <strong>將素材拖曳至這裡</strong>
              <small>或雙擊上方素材，開始編排禮物</small>
            </div>
          )}
          {layout.boxes.map((box, index) => {
            const { flexible, ratio, src } = giftCover(
              index,
              box.cover,
              materials,
            );
            return (
              <div
                key={index}
                className={`layout-tile${selected === index ? " selected" : ""}${overlaps.has(index) ? " overlapping" : ""}${cropEdit?.index === index ? " layout-tile-cropping" : ""}`}
                inert={!!cropEdit}
                style={{
                  left: `${(box.left / LAYOUT_WIDTH) * 100}%`,
                  top: `${(box.top / layout.height) * 100}%`,
                  width: `${(box.width / LAYOUT_WIDTH) * 100}%`,
                  height: `${(box.height / layout.height) * 100}%`,
                }}
              >
                <button
                  type="button"
                  className="layout-tile-image"
                  aria-label={`第 ${index + 1} 格，${flexible ? "長寬可調整" : "原始比例鎖定"}`}
                  aria-pressed={selected === index}
                  onClick={() => setSelected(index)}
                  onDoubleClick={() => {
                    if (flexible) startCrop(index);
                  }}
                  onPointerDown={(event) => beginDrag(event, index, "move")}
                  onPointerMove={drag}
                  onPointerUp={endDrag}
                  onLostPointerCapture={endDrag}
                  onKeyDown={(event) => {
                    const directions: Record<string, [number, number]> = {
                      ArrowLeft: [-1, 0],
                      ArrowRight: [1, 0],
                      ArrowUp: [0, -1],
                      ArrowDown: [0, 1],
                    };
                    if (!directions[event.key] || saving) return;
                    event.preventDefault();
                    const [dx, dy] = directions[event.key];
                    const step = event.shiftKey ? 10 : 1;
                    setSelected(index);
                    moveBox(
                      index,
                      box,
                      box.left + dx * step,
                      box.top + dy * step,
                    );
                  }}
                >
                  <span
                    style={
                      flexible
                        ? cropImageStyle(
                            box.width,
                            box.height,
                            ratio,
                            box.crop ?? DEFAULT_GIFT_CROP,
                          )
                        : { position: "absolute", inset: 0 }
                    }
                  >
                    <Image
                      src={src}
                      alt=""
                      fill
                      unoptimized
                      draggable={false}
                      style={{ objectFit: "contain" }}
                    />
                  </span>
                  <span className="layout-tile-number">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </button>
                <button
                  type="button"
                  className="layout-resize"
                  aria-label={`調整第 ${index + 1} 格大小`}
                  onPointerDown={(event) => beginDrag(event, index, "resize")}
                  onPointerMove={drag}
                  onPointerUp={endDrag}
                  onLostPointerCapture={endDrag}
                  onClick={() => setSelected(index)}
                />
              </div>
            );
          })}
          {cropEdit && (
            <GiftCropOverlay
              draft={cropEdit.draft}
              cover={
                giftCover(cropEdit.index, layout.boxes[cropEdit.index].cover)
                  .cover
              }
              canvasHeight={layout.height}
              onChange={(draft) =>
                setCropEdit((current) => current && { ...current, draft })
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
