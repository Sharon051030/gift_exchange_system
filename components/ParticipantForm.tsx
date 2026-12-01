"use client";

import { useRef, useState, type FormEvent } from "react";

export function ParticipantForm({
  onAdded,
}: {
  onAdded: (name: string) => void;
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
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/participants", {
        method: "POST",
        body: fields,
      });
      const result = (await response.json().catch(() => null)) as {
        name?: string;
        message?: string;
      } | null;
      if (!response.ok || !result?.name) {
        throw new Error(result?.message ?? "暫時無法儲存，請再試一次。");
      }
      form.reset();
      requestId.current = null;
      onAdded(result.name);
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
      <h2 id="participant-registration-title">新增參加者</h2>
      <p>每位參加者需上傳一張照片。已結束的獎池會在下一輪納入新成員。</p>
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
