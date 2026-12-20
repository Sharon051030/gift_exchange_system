"use client";

import { useState, useRef } from "react";
import type { GiftPool } from "@/lib/draw-engine";
import { bulkAddLocalParticipants } from "@/lib/browser-storage";

export function BrowserBulkImport({
  pool,
  onAdded,
}: {
  pool: GiftPool;
  onAdded: (name: string, nextRound: boolean) => void;
}) {
  const [files, setFiles] = useState<File[]>([]),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [dragging, setDragging] = useState(false);
  const folder = useRef<HTMLInputElement>(null),
    multiple = useRef<HTMLInputElement>(null);
  function select(values: FileList | File[]) {
    const chosen = Array.from(values).filter(
      (file) =>
        /\.(jpe?g|png|webp)$/i.test(file.name) ||
        /image\/(jpeg|png|webp)/.test(file.type),
    );
    setFiles(chosen);
    setNotice(
      chosen.length
        ? `已選擇 ${chosen.length} 張照片。`
        : "資料夾中找不到可匯入的照片。",
    );
  }
  async function submit() {
    if (!files.length || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await bulkAddLocalParticipants(pool, files);
      setNotice(
        `已匯入 ${result.count} 位參加者${result.failed.length ? `，${result.failed.length} 張照片讀取失敗：${result.failed.slice(0, 3).join("、")}` : ""}。`,
      );
      setFiles([]);
      if (result.count) onAdded(`${result.count} 位參加者`, result.nextRound);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "批次匯入失敗。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="participant-registration local-bulk-import">
      <h2>批次匯入{pool === "good" ? "好禮物" : "壞禮物"}照片</h2>
      <p>照片檔名自動成為姓名，匯入後可修改。照片只存入本機。</p>
      <div
        className={`local-photo-drop${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy) select(e.dataTransfer.files);
        }}
      >
        <strong>拖曳照片到此</strong>
        <div className="layout-actions">
          <button
            type="button"
            disabled={busy}
            onClick={() => folder.current?.click()}
          >
            選擇整個資料夾
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => multiple.current?.click()}
          >
            選擇多張照片
          </button>
          <input
            ref={folder}
            type="file"
            {...{ webkitdirectory: "" }}
            multiple
            hidden
            aria-label="選擇參加者資料夾"
            onChange={(e) => {
              if (e.currentTarget.files) select(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
          <input
            ref={multiple}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            hidden
            aria-label="選擇多張參加者照片"
            onChange={(e) => {
              if (e.currentTarget.files) select(e.currentTarget.files);
              e.currentTarget.value = "";
            }}
          />
        </div>
        {files.length > 0 && (
          <p>
            {files
              .slice(0, 5)
              .map((file) => file.name)
              .join("、")}
            {files.length > 5 ? ` 等 ${files.length} 張` : ""}
          </p>
        )}
      </div>
      <button
        type="button"
        className="local-import-button"
        disabled={!files.length || busy}
        onClick={() => void submit()}
      >
        {busy ? "正在本機處理照片…" : `匯入 ${files.length} 位參加者`}
      </button>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
