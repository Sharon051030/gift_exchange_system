"use client";

import { useRef, useState, type FormEvent } from "react";
import type { GiftPool } from "@/lib/draw-engine";
import { activityFetch } from "@/lib/activity-client";

export function ParticipantForm({
  pool,
  onAdded,
}: {
  pool: GiftPool;
  onAdded: (name: string, nextRound: boolean) => void;
}) {
  const requestId = useRef<string | null>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    submitting.current = true;
    requestId.current ??= crypto.randomUUID();
    fields.set("requestId", requestId.current);
    fields.set("pool", pool);
    setBusy(true);
    setError("");
    try {
      const response = await activityFetch("/api/admin/participants", {
        method: "POST",
        body: fields,
      });
      const result = (await response.json().catch(() => null)) as {
        name?: string;
        nextRound?: boolean;
        message?: string;
      } | null;
      if (!response.ok || !result?.name) {
        throw new Error(result?.message ?? "暫時無法儲存，請再試一次。");
      }
      form.reset();
      requestId.current = null;
      onAdded(result.name, result.nextRound === true);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "暫時無法儲存，請再試一次。",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      className="participant-registration"
      aria-labelledby="participant-registration-title"
    >
      <h2 id="participant-registration-title">
        新增{pool === "good" ? "好禮物" : "壞禮物"}參加者
      </h2>
      <p>
        姓名與照片加入目前獎池。若已進入最後一輪拆封或抽獎完成，新成員將於下一輪納入。
      </p>
      <form
        onSubmit={submit}
        onChange={() => {
          requestId.current = null;
        }}
      >
        <label>
          姓名
          <input
            name="name"
            required
            maxLength={60}
            autoComplete="off"
            disabled={busy}
          />
        </label>
        <label>
          照片（JPG、PNG 或 WebP，最多 3 MB）
          <input
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required
            disabled={busy}
          />
        </label>
        <button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? "儲存中…" : "加入參加者"}
        </button>
      </form>
      {error ? (
        <p className="admin-alert-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
