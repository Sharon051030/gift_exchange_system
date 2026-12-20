"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  changeLocalPassword,
  exportLocalBackup,
  importLocalBackup,
} from "@/lib/browser-storage";
import { downloadLocalFile } from "@/lib/activity-client";
import { validateBackup } from "@/lib/browser-event";

export function LocalBackupPanel({ onImported }: { onImported: () => void }) {
  const file = useRef<HTMLInputElement>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失敗。");
    } finally {
      setBusy(false);
    }
  }
  async function backup() {
    await perform(async () => {
      const data = await exportLocalBackup();
      downloadLocalFile(
        `christmas-gift-backup-${new Date().toISOString().slice(0, 10)}.json`,
        new Blob([JSON.stringify(data)], { type: "application/json" }),
      );
      setNotice("完整活動備份已匯出，請保存在自己的電腦。");
    });
  }
  async function restore(selected: File) {
    await perform(async () => {
      const input: unknown = JSON.parse(await selected.text()),
        event = validateBackup(input);
      if (
        !window.confirm(
          `還原「${event.name}」？\n好禮物 ${event.pools.good.participants.length} 人、壞禮物 ${event.pools.bad.participants.length} 人。\n本瀏覽器現有活動資料將被此備份取代。`,
        )
      )
        return;
      const result = await importLocalBackup(input);
      setNotice(
        `已還原好禮物 ${result.good} 人、壞禮物 ${result.bad} 人，並恢復抽獎與排版。`,
      );
      onImported();
    });
  }
  async function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      fields = new FormData(form);
    await perform(async () => {
      if (fields.get("next") !== fields.get("confirmation"))
        throw new Error("兩次新密碼不一致。");
      await changeLocalPassword(
        String(fields.get("current")),
        String(fields.get("next")),
      );
      form.reset();
      setNotice("主持人密碼已更新。");
    });
  }
  return (
    <section className="admin-section-block local-backup-panel">
      <div className="block-heading">
        <div>
          <h2>本機活動備份</h2>
          <p>
            備份包含姓名、照片、兩個獎池、排版和抽獎歷史。換電腦或清除瀏覽器資料前請先備份。
          </p>
        </div>
      </div>
      <div className="layout-actions">
        <button type="button" disabled={busy} onClick={() => void backup()}>
          匯出完整活動備份
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          匯入活動備份
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          aria-label="選擇本機活動備份"
          hidden
          onChange={(e) => {
            const selected = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (selected) void restore(selected);
          }}
        />
      </div>
      <h3>更改主持人密碼</h3>
      <form className="local-password-form" onSubmit={password}>
        <label>
          原密碼
          <input
            name="current"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        <label>
          新密碼
          <input
            name="next"
            type="password"
            autoComplete="new-password"
            minLength={4}
            required
          />
        </label>
        <label>
          確認新密碼
          <input
            name="confirmation"
            type="password"
            autoComplete="new-password"
            minLength={4}
            required
          />
        </label>
        <button type="submit" disabled={busy}>
          更新密碼
        </button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="admin-alert-error">
          {error}
        </p>
      )}
    </section>
  );
}
