"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DrawResult, Participant } from "@/lib/demo-store";
import type { Principal } from "@/lib/authorization";
import { authClient } from "@/lib/auth-client";
import type { GiftPool } from "@/lib/draw-engine";
import { participantPhotoUrl } from "@/lib/participant-photo";
import { PauseIcon, PlayIcon } from "./Icons";
import { ParticipantForm } from "./ParticipantForm";
import { GiftLayoutEditor } from "./GiftLayoutEditor";
import { BROWSER_DATA_MODE } from "@/lib/data-mode";
import { activityFetch, downloadLocalFile } from "@/lib/activity-client";
import { editLocalParticipant, logoutLocalHost } from "@/lib/browser-storage";
import { BrowserBulkImport } from "./BrowserBulkImport";
import { LocalBackupPanel } from "./LocalBackupPanel";

type ModuleId =
  | "overview"
  | "participants"
  | "gifts"
  | "layout"
  | "control"
  | "exceptions"
  | "records";

type ParticipantRow = Participant & {
  attendance: string;
  drawStatus: string;
  giftStatus: string;
};

type GiftRow = {
  id: string;
  pool: GiftPool;
  inventoryNumber: string;
  provider: Participant;
  inventoryStatus: string;
  assignmentStatus: string;
  slotNumber: number | null;
  drawerName: string | null;
};

type PoolSummary = {
  eventName: string;
  pool: GiftPool;
  paused: boolean;
  total: number;
  openedCount: number;
  remaining: number;
  complete: boolean;
  currentDrawer: Participant | null;
  starterDrawn: boolean;
  opened: DrawResult[];
  completedDrawerIds: string[];
  startParticipantId: string | null;
  version: string;
  reservedSlot: number | null;
  canRedraw: boolean;
  redrawPending: boolean;
};

type AdminData = {
  event: {
    name: string;
    status: string;
    rulesVersion: string;
    participantCount: number;
    updatedAt: string;
  };
  paused: boolean;
  pools: Record<GiftPool, PoolSummary>;
  participants: Record<GiftPool, ParticipantRow[]>;
  gifts: GiftRow[];
  auditLogs: Array<{
    id: string;
    createdAt: string;
    actor: string;
    action: string;
    target: string;
    detail: string;
    outcome: string;
  }>;
  health: {
    blockingIssues: string[];
    warnings: string[];
    connection: string;
    pendingCorrections: number;
    absentParticipants: number;
    missingGifts: number;
  };
  viewerRole: "admin" | "host" | "viewer";
};

const modules: Array<{ id: ModuleId; label: string; description: string }> = [
  { id: "overview", label: "活動總覽", description: "健康與進度" },
  { id: "participants", label: "參加者", description: "名單與資格" },
  { id: "gifts", label: "禮物管理", description: "庫存與分配" },
  { id: "layout", label: "禮物排版", description: "手動配置舞台" },
  { id: "control", label: "抽獎控制", description: "接棒與舞台" },
  { id: "exceptions", label: "例外中心", description: "缺額與修正" },
  { id: "records", label: "紀錄匯出", description: "稽核與 CSV" },
];

const timeFormatter = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function AdminDashboard({
  principal,
  onLocalLogout,
}: {
  principal: Principal;
  onLocalLogout?: () => void;
}) {
  const router = useRouter();
  const [data, setData] = useState<AdminData | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>("overview");
  const [pool, setPool] = useState<GiftPool>("good");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [redrawBusy, setRedrawBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const resetTriggerRef = useRef<HTMLButtonElement>(null);

  async function requestOverview(signal?: AbortSignal) {
    const response = await activityFetch("/api/admin/overview", {
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new Error("後台資料暫時無法載入。");
    const payload = (await response.json()) as AdminData;
    setData(payload);
    setError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    void activityFetch("/api/admin/overview", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("後台資料暫時無法載入。");
        return (await response.json()) as AdminData;
      })
      .then((payload) => {
        setData(payload);
        setError("");
      })
      .catch((requestError: unknown) => {
        if (
          requestError instanceof DOMException &&
          requestError.name === "AbortError"
        )
          return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "後台資料暫時無法載入。",
        );
      });
    return () => controller.abort();
  }, []);

  const filteredParticipants = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("zh-TW");
    const participants = data?.participants[pool] ?? [];
    if (!normalized) return participants;
    return participants.filter((participant) =>
      `${participant.name} ${participant.id}`
        .toLocaleLowerCase("zh-TW")
        .includes(normalized),
    );
  }, [data, query, pool]);

  // Keep the selected pool's most recent completed result available while the
  // host has the control panel open in a separate tab from the draw stage.
  useEffect(() => {
    if (
      activeModule !== "control" ||
      redrawBusy ||
      pauseBusy ||
      resetOpen ||
      refreshing
    )
      return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const response = await activityFetch("/api/admin/overview", {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
        });
        if (!response.ok) return;
        const payload = (await response.json()) as AdminData;
        if (!controller.signal.aborted) setData(payload);
      } catch {
        /* Keep the previous valid controls during a momentary connection loss. */
      } finally {
        checking = false;
      }
    }
    void check();
    const timer = window.setInterval(check, 4000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [activeModule, redrawBusy, pauseBusy, resetOpen, refreshing]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    setError("");
    try {
      await requestOverview();
      setNotice("後台資料已更新。");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "後台資料暫時無法載入。",
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function togglePause() {
    if (!data || pauseBusy) return;
    setPauseBusy(true);
    setError("");
    try {
      const response = await activityFetch("/api/event/pause", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ paused: !data.paused }),
      });
      const payload = (await response.json()) as {
        paused?: boolean;
        message?: string;
      };
      if (!response.ok || typeof payload.paused !== "boolean") {
        throw new Error(payload.message ?? "活動狀態無法更新。");
      }
      await requestOverview();
      setNotice(
        payload.paused
          ? "活動已暫停，舞台停止接受新抽獎。"
          : "活動已恢復，舞台可以繼續抽獎。",
      );
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "活動狀態無法更新。",
      );
    } finally {
      setPauseBusy(false);
    }
  }

  async function resetActivity(confirmation: string) {
    if (!data || resetBusy || principal.role !== "admin") return;
    setResetBusy(true);
    setResetError("");
    try {
      const response = await activityFetch("/api/admin/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      const payload = (await response.json()) as {
        clearedDraws?: number;
        message?: string;
      };
      if (!response.ok || typeof payload.clearedDraws !== "number") {
        throw new Error(payload.message ?? "活動無法重置。");
      }
      await requestOverview();
      setResetOpen(false);
      setNotice(
        `活動已重置，清除本輪 ${payload.clearedDraws} 筆抽獎結果；${BROWSER_DATA_MODE ? "已移除預定刪除的參加者，其餘名單與歷史稽核紀錄已保留。" : "名單與歷史稽核紀錄已保留。"}`,
      );
    } catch (requestError) {
      setResetError(
        requestError instanceof Error
          ? requestError.message
          : "活動無法重置，現有資料未變更。",
      );
    } finally {
      setResetBusy(false);
    }
  }

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  async function redrawLatest() {
    if (!data || redrawBusy || pauseBusy) return;
    const summary = data.pools[pool];
    const last = summary.opened.at(-1);
    if (!last || !summary.canRedraw) return;
    const label = pool === "good" ? "好禮物" : "壞禮物";
    const pending =
      summary.reservedSlot !== null
        ? `\n同時取消正在拆封的第 ${summary.reservedSlot} 格。`
        : "";
    if (
      !window.confirm(
        `確定重抽${label}上一筆？\n收禮人：${last.drawer.name}\n原抽中：${last.provider.name}\n第 ${last.slotNumber} 格將重新包裝並保留另一位合法人選。${pending}`,
      )
    )
      return;
    setRedrawBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await activityFetch("/api/admin/redraw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pool,
          drawId: last.id,
          expectedVersion: summary.version,
          expectedReservedSlot: summary.reservedSlot,
        }),
        signal: AbortSignal.timeout(14000),
      });
      const payload = (await response.json()) as {
        slotNumber?: number;
        recipientName?: string;
        message?: string;
      };
      if (!response.ok || !payload.slotNumber || !payload.recipientName)
        throw new Error(payload.message ?? "重抽暫時無法完成。");
      setNotice(
        `${label}已恢復 ${payload.recipientName} 收禮，請回到舞台重新拆開第 ${payload.slotNumber} 格。`,
      );
      await requestOverview();
    } catch (failure) {
      await requestOverview().catch(() => {});
      setError(
        failure instanceof Error && failure.name !== "TimeoutError"
          ? failure.message
          : "重抽結果暫時無法確認，請更新資料。",
      );
    } finally {
      setRedrawBusy(false);
    }
  }

  async function removeParticipant(participant: ParticipantRow) {
    const memberPool = pool;
    const label = memberPool === "good" ? "好禮物" : "壞禮物";
    if (
      deletingId ||
      !window.confirm(`確定將 ${participant.name} 移出${label}獎池？${BROWSER_DATA_MODE ? "若已開始拆封，將於下次活動重置時移除。" : ""}`)
    )
      return;
    setDeletingId(participant.id);
    setError("");
    setNotice("");
    try {
      const response = await activityFetch(
        `/api/admin/participants?id=${encodeURIComponent(participant.id)}&pool=${memberPool}`,
        {
          method: "DELETE",
        },
      );
      const payload = (await response.json()) as {
        name?: string;
        pendingReset?: boolean;
        message?: string;
      };
      if (!response.ok) throw new Error(payload.message ?? "無法刪除參加者。");
      setNotice(payload.pendingReset
        ? `已登記移除 ${participant.name}，重置後將自${label}獎池刪除。`
        : `已將 ${participant.name} 移出${label}獎池。`);
      await requestOverview();
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "無法刪除參加者。",
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function editParticipant(participant: ParticipantRow) {
    const name = window.prompt("修改此獎池參加者姓名", participant.name);
    if (name === null) return;
    try {
      await editLocalParticipant(pool, participant.id, name);
      await requestOverview();
      setNotice("已更新參加者姓名。");
    } catch (error) {
      setError(error instanceof Error ? error.message : "無法修改參加者。");
    }
  }

  if (!data) {
    return (
      <main className="admin-loading">
        <span className="admin-loading-mark" aria-hidden="true">
          ✦
        </span>
        <h1>主持控制台載入中</h1>
        {error ? (
          <div className="admin-load-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => void refresh()}>
              重新載入
            </button>
          </div>
        ) : (
          <p>正在核對名單、禮物與接棒狀態。</p>
        )}
      </main>
    );
  }

  return (
    <>
      <main className="admin-page" inert={resetOpen ? true : undefined}>
        <header className="admin-topbar">
          <div>
            <p className="admin-brand">Christmas Mystery Gift</p>
            <span>主持控制台</span>
          </div>
          <div className="admin-event-state" aria-live="polite">
            <span
              className={`state-dot ${data.paused ? "paused" : "live"}`}
              aria-hidden="true"
            />
            <strong>{data.paused ? "活動暫停" : "活動進行中"}</strong>
            <span>{data.event.rulesVersion}</span>
          </div>
          <div className="admin-top-actions">
            <button
              type="button"
              className="admin-refresh"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={() => void refresh()}
            >
              {refreshing ? "更新中" : "更新資料"}
            </button>
            <Link href="/draw">前往舞台</Link>
            <button
              type="button"
              className="admin-signout"
              onClick={() => {
                if (BROWSER_DATA_MODE) {
                  logoutLocalHost();
                  onLocalLogout?.();
                  return;
                }
                void authClient.signOut().then(() => {
                  router.replace("/login");
                  router.refresh();
                });
              }}
            >
              登出 {principal.name}
            </button>
          </div>
        </header>

        <div className="admin-demo-banner" role="status">
          <strong>{principal.role === "admin" ? "管理員" : "主持人"}</strong>
          <span>
            {BROWSER_DATA_MODE
              ? "本機主持人模式 · 名單、照片和抽獎資料僅存在這個瀏覽器。"
              : "已啟用伺服器端角色權限、資料庫交易與集中式操作限流。"}
          </span>
        </div>

        {error ? (
          <div className="admin-alert admin-alert-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError("")}>
              關閉
            </button>
          </div>
        ) : null}
        {notice ? (
          <div className="admin-alert admin-alert-success" role="status">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")}>
              關閉
            </button>
          </div>
        ) : null}

        <div className="admin-shell">
          <aside className="admin-sidebar">
            <nav aria-label="後台模組">
              {modules.map((module) => (
                <button
                  key={module.id}
                  type="button"
                  className={activeModule === module.id ? "active" : ""}
                  aria-current={activeModule === module.id ? "page" : undefined}
                  onClick={() => setActiveModule(module.id)}
                >
                  <strong>{module.label}</strong>
                  <span>{module.description}</span>
                </button>
              ))}
            </nav>
            <div className="admin-sidebar-note">
              <span>最後更新</span>
              <strong>
                {timeFormatter.format(new Date(data.event.updatedAt))}
              </strong>
            </div>
          </aside>

          <section className="admin-content">
            {activeModule === "overview" ? (
              <OverviewPanel data={data} onOpenModule={setActiveModule} />
            ) : null}
            {activeModule === "participants" ? (
              <ParticipantsPanel
                rows={filteredParticipants}
                total={data.participants[pool].length}
                pool={pool}
                onPoolChange={(next) => {
                  setPool(next);
                  setQuery("");
                }}
                query={query}
                searchRef={searchRef}
                onQueryChange={setQuery}
                onClear={clearSearch}
                deletingId={deletingId}
                onDelete={removeParticipant}
                onEdit={editParticipant}
                onAdded={(name, nextRound) => {
                  setQuery("");
                  setNotice(
                    `已將 ${name} 加入${pool === "good" ? "好禮物" : "壞禮物"}獎池${nextRound ? "，於下一輪納入" : ""}。`,
                  );
                  void requestOverview().catch(() =>
                    setError("已儲存參加者，請更新資料以重新載入名單。"),
                  );
                }}
              />
            ) : null}
            {activeModule === "gifts" ? (
              <GiftsPanel data={data} pool={pool} onPoolChange={setPool} />
            ) : null}
            {activeModule === "layout" ? <GiftLayoutEditor /> : null}
            {activeModule === "control" ? (
              <ControlPanel
                data={data}
                pool={pool}
                onPoolChange={setPool}
                pauseBusy={pauseBusy}
                onTogglePause={togglePause}
                redrawBusy={redrawBusy}
                onRedraw={redrawLatest}
                canReset={principal.role === "admin"}
                resetTriggerRef={resetTriggerRef}
                onOpenReset={() => {
                  setResetError("");
                  setResetOpen(true);
                }}
              />
            ) : null}
            {activeModule === "exceptions" ? (
              <ExceptionsPanel data={data} />
            ) : null}
            {activeModule === "records" ? (
              <RecordsPanel
                data={data}
                pool={pool}
                onPoolChange={setPool}
                canExport={principal.role === "admin"}
                onImported={() => {
                  void requestOverview().catch(() =>
                    setError("資料已還原，請更新資料。"),
                  );
                }}
              />
            ) : null}
          </section>
        </div>
      </main>
      {resetOpen ? (
        <ResetActivityDialog
          eventName={data.event.name}
          busy={resetBusy}
          error={resetError}
          restoreFocusRef={resetTriggerRef}
          onCancel={() => {
            if (resetBusy) return;
            setResetOpen(false);
            setResetError("");
          }}
          onConfirm={resetActivity}
        />
      ) : null}
    </>
  );
}

function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="admin-section-header">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action ? <div className="section-action">{action}</div> : null}
    </header>
  );
}

function PoolToggle({
  pool,
  onChange,
}: {
  pool: GiftPool;
  onChange: (pool: GiftPool) => void;
}) {
  return (
    <div className="admin-pool-toggle" aria-label="選擇獎池">
      <button
        type="button"
        className={pool === "good" ? "active" : ""}
        aria-pressed={pool === "good"}
        onClick={() => onChange("good")}
      >
        好禮物
      </button>
      <button
        type="button"
        className={pool === "bad" ? "active" : ""}
        aria-pressed={pool === "bad"}
        onClick={() => onChange("bad")}
      >
        壞禮物
      </button>
    </div>
  );
}

function StatusTag({ value }: { value: string }) {
  const tone =
    value.includes("完成") ||
    value.includes("成功") ||
    value.includes("到場") ||
    value.includes("正常")
      ? "success"
      : value.includes("目前") || value.includes("進行")
        ? "current"
        : value.includes("暫停") || value.includes("待")
          ? "pending"
          : "neutral";
  return <span className={`status-tag ${tone}`}>{value}</span>;
}

function OverviewPanel({
  data,
  onOpenModule,
}: {
  data: AdminData;
  onOpenModule: (module: ModuleId) => void;
}) {
  const healthItems = [
    ["有效參加者", data.event.participantCount, "人"],
    ["好禮剩餘", data.pools.good.remaining, "份"],
    ["壞禮剩餘", data.pools.bad.remaining, "份"],
    ["欠繳禮物", data.health.missingGifts, "份"],
    ["待處理修正", data.health.pendingCorrections, "筆"],
    ["連線狀態", data.health.connection, ""],
  ] as const;
  return (
    <>
      <SectionHeader
        title="活動總覽"
        description="先確認活動健康，再讓下一位參加者上場。"
      />
      <section className="health-ledger" aria-label="活動健康指標">
        {healthItems.map(([label, value, unit]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>
              {value}
              <small>{unit}</small>
            </strong>
          </div>
        ))}
      </section>

      <section className="admin-section-block">
        <div className="block-heading">
          <div>
            <h2>雙獎池進度</h2>
            <p>兩條接棒循環彼此獨立，禮物拆封確認後增加一筆結果。</p>
          </div>
          <button
            type="button"
            className="text-action"
            onClick={() => onOpenModule("control")}
          >
            開啟抽獎控制
          </button>
        </div>
        <div className="pool-progress-list">
          {(["good", "bad"] as GiftPool[]).map((pool) => {
            const summary = data.pools[pool];
            return (
              <article key={pool} className="pool-progress-row">
                <div className={`pool-seal ${pool}`}>
                  {pool === "good" ? "好" : "壞"}
                </div>
                <div className="pool-progress-main">
                  <div>
                    <h3>{pool === "good" ? "好禮物獎池" : "壞禮物獎池"}</h3>
                    <span>
                      目前接棒：
                      <strong>
                        {summary.currentDrawer?.name ?? "等待抽起始人"}
                      </strong>
                    </span>
                  </div>
                  <progress
                    value={summary.openedCount}
                    max={Math.max(1, summary.total)}
                  >
                    {summary.openedCount} / {summary.total}
                  </progress>
                </div>
                <div className="pool-progress-count">
                  <strong>{summary.openedCount}</strong>
                  <span>/ {summary.total}</span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="admin-section-block readiness-block">
        <div className="block-heading">
          <div>
            <h2>開始條件</h2>
            <p>依企劃書的嚴格接棒政策檢查。</p>
          </div>
          <StatusTag
            value={
              data.health.blockingIssues.length === 0 ? "可繼續" : "需要處理"
            }
          />
        </div>
        {data.health.blockingIssues.length > 0 && (
          <ul className="admin-alert-error" role="alert">
            {data.health.blockingIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
        <ul className="readiness-list">
          <li>
            <span aria-hidden="true">✓</span>
            <div>
              <strong>名單與資格一致</strong>
              <p>
                好禮物 {data.participants.good.length} 人、壞禮物{" "}
                {data.participants.bad.length} 人，分別依各自名單抽獎。
              </p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">✓</span>
            <div>
              <strong>禮物庫存一致</strong>
              <p>
                好禮物 {data.participants.good.length} 份、壞禮物{" "}
                {data.participants.bad.length} 份。
              </p>
            </div>
          </li>
          <li>
            <span aria-hidden="true">✓</span>
            <div>
              <strong>接棒鏈可以延續</strong>
              <p>目前沒有提早封閉的小圈或待處理修正。</p>
            </div>
          </li>
        </ul>
      </section>
    </>
  );
}

function ParticipantsPanel({
  rows,
  total,
  pool,
  onPoolChange,
  query,
  searchRef,
  onQueryChange,
  onClear,
  onAdded,
  deletingId,
  onDelete,
  onEdit,
}: {
  rows: ParticipantRow[];
  total: number;
  pool: GiftPool;
  onPoolChange: (pool: GiftPool) => void;
  query: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onQueryChange: (value: string) => void;
  onClear: () => void;
  onAdded: (name: string, nextRound: boolean) => void;
  deletingId: string | null;
  onDelete: (participant: ParticipantRow) => Promise<void>;
  onEdit: (participant: ParticipantRow) => Promise<void>;
}) {
  return (
    <>
      <SectionHeader
        title="參加者管理"
        description="兩個獎池各自管理參加者名單與照片。每個獎池至少兩人即可開始抽獎。"
        action={<PoolToggle pool={pool} onChange={onPoolChange} />}
      />
      <div className="participant-pool-toolbar">
        <strong>
          {pool === "good" ? "好禮物" : "壞禮物"}獎池 · {total} 位參加者
        </strong>
        <div className="admin-search">
          <label htmlFor="participant-search">搜尋姓名或編號</label>
          <div>
            <input
              ref={searchRef}
              id="participant-search"
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="例如：林安安"
            />
            {query ? (
              <button
                type="button"
                aria-label="清除參加者搜尋"
                onClick={onClear}
              >
                ×
              </button>
            ) : null}
          </div>
        </div>
      </div>
      <ParticipantForm key={pool} pool={pool} onAdded={onAdded} />
      {BROWSER_DATA_MODE && (
        <BrowserBulkImport key={`bulk-${pool}`} pool={pool} onAdded={onAdded} />
      )}
      <div className="table-summary" role="status">
        顯示 {rows.length} / {total} 位參加者
      </div>
      <div className="admin-table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">參加者</th>
              <th scope="col">到場</th>
              <th scope="col">抽獎資格</th>
              <th scope="col">禮物狀態</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((participant) => {
              const photoUrl = participantPhotoUrl(participant);
              return (
                <tr key={participant.id}>
                  <th scope="row">
                    <span
                      className={`admin-avatar tone-${participant.avatarTone}`}
                      aria-hidden="true"
                    >
                      {photoUrl ? (
                        <Image
                          src={photoUrl}
                          alt=""
                          width={40}
                          height={40}
                          unoptimized={participant.hasPhoto}
                        />
                      ) : (
                        participant.initials
                      )}
                    </span>
                    <span>
                      <strong>{participant.name}</strong>
                      <small>{participant.id}</small>
                    </span>
                  </th>
                  <td>
                    <StatusTag value={participant.attendance} />
                  </td>
                  <td>
                    <StatusTag value={participant.drawStatus} />
                  </td>
                  <td>
                    <StatusTag value={participant.giftStatus} />
                  </td>
                  <td>
                    {BROWSER_DATA_MODE && (
                      <button
                        type="button"
                        className="text-action"
                        onClick={() => void onEdit(participant)}
                      >
                        編輯姓名
                      </button>
                    )}
                    <button
                      type="button"
                      className="text-action"
                      disabled={deletingId !== null || participant.attendance === "重置後移除"}
                      aria-label={`刪除 ${participant.name}`}
                      onClick={() => void onDelete(participant)}
                    >
                      {participant.attendance === "重置後移除" ? "重置後移除" : deletingId === participant.id ? "刪除中…" : "刪除"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 ? (
          <div className="admin-empty">
            <strong>
              {total === 0 ? "此獎池尚未新增參加者" : "找不到符合的參加者"}
            </strong>
            <span>
              {total === 0
                ? "使用上方表單加入姓名與照片。"
                : "清除搜尋文字，查看完整名單。"}
            </span>
            {query && (
              <button type="button" onClick={onClear}>
                清除搜尋
              </button>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

function GiftsPanel({
  data,
  pool,
  onPoolChange,
}: {
  data: AdminData;
  pool: GiftPool;
  onPoolChange: (pool: GiftPool) => void;
}) {
  const rows = data.gifts.filter((gift) => gift.pool === pool);
  const assigned = rows.filter(
    (gift) => gift.assignmentStatus === "已分配",
  ).length;
  return (
    <>
      <SectionHeader
        title="禮物管理"
        description="庫存到場與抽獎分配分開記錄；已分配結果不可直接覆寫。"
        action={<PoolToggle pool={pool} onChange={onPoolChange} />}
      />
      <div className="inventory-strip">
        <span>
          已到場 <strong>{rows.length}</strong>
        </span>
        <span>
          已分配 <strong>{assigned}</strong>
        </span>
        <span>
          待分配 <strong>{rows.length - assigned}</strong>
        </span>
      </div>
      <div className="admin-table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">禮物編號</th>
              <th scope="col">提供者</th>
              <th scope="col">庫存</th>
              <th scope="col">分配</th>
              <th scope="col">格子</th>
              <th scope="col">抽獎者</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((gift) => (
              <tr key={gift.id}>
                <th scope="row">{gift.inventoryNumber}</th>
                <td>{gift.provider.name}</td>
                <td>
                  <StatusTag value={gift.inventoryStatus} />
                </td>
                <td>
                  <StatusTag value={gift.assignmentStatus} />
                </td>
                <td>
                  {gift.slotNumber
                    ? `#${String(gift.slotNumber).padStart(2, "0")}`
                    : "—"}
                </td>
                <td>{gift.drawerName ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ControlPanel({
  data,
  pool,
  onPoolChange,
  pauseBusy,
  onTogglePause,
  redrawBusy,
  onRedraw,
  canReset,
  resetTriggerRef,
  onOpenReset,
}: {
  data: AdminData;
  pool: GiftPool;
  onPoolChange: (pool: GiftPool) => void;
  pauseBusy: boolean;
  onTogglePause: () => Promise<void>;
  redrawBusy: boolean;
  onRedraw: () => Promise<void>;
  canReset: boolean;
  resetTriggerRef: React.RefObject<HTMLButtonElement | null>;
  onOpenReset: () => void;
}) {
  const summary = data.pools[pool];
  const recent = summary.opened.slice(-8).reverse();
  return (
    <>
      <SectionHeader
        title="抽獎控制"
        description="舞台只顯示公開結果；主持操作以已保存的狀態為準。"
        action={<PoolToggle pool={pool} onChange={onPoolChange} />}
      />
      <section className="control-stage-strip">
        <div>
          <span>目前接棒者</span>
          <strong>{summary.currentDrawer?.name ?? "等待抽起始人"}</strong>
          <small>{pool === "good" ? "好禮物獎池" : "壞禮物獎池"}</small>
        </div>
        <div className="control-progress">
          <span>接棒進度</span>
          <strong>
            {summary.openedCount} / {summary.total}
          </strong>
          <progress
            value={summary.openedCount}
            max={Math.max(1, summary.total)}
          >
            {summary.openedCount} / {summary.total}
          </progress>
        </div>
        <button
          type="button"
          className={data.paused ? "resume-control" : "pause-control"}
          disabled={pauseBusy}
          aria-busy={pauseBusy}
          onClick={() => void onTogglePause()}
        >
          {data.paused ? <PlayIcon /> : <PauseIcon />}
          <span>{data.paused ? "恢復活動" : "緊急暫停"}</span>
        </button>
      </section>
      <section className="admin-section-block">
        <div className="block-heading">
          <div>
            <h2>最近接棒</h2>
            <p>重播只讀取既有結果，不會再次抽獎。</p>
          </div>
          <Link
            className="text-action"
            href={pool === "good" ? "/draw" : "/draw?pool=bad"}
          >
            開啟舞台畫面
          </Link>
        </div>
        {recent.length ? (
          <ol className="chain-list">
            {recent.map((draw) => (
              <li key={draw.id}>
                <span>{String(draw.sequence).padStart(2, "0")}</span>
                <strong>{draw.drawer.name}</strong>
                <i aria-hidden="true">→</i>
                <strong>{draw.provider.name}</strong>
                <small>格子 #{String(draw.slotNumber).padStart(2, "0")}</small>
              </li>
            ))}
          </ol>
        ) : (
          <div className="admin-empty compact">
            <strong>尚未開始抽獎</strong>
            <span>
              {summary.currentDrawer
                ? `第一位接棒者是 ${summary.currentDrawer.name}。`
                : "請在抽獎舞台抽出起始收禮人。"}
            </span>
          </div>
        )}
      </section>
      <section className="redraw-zone" aria-label="重抽上一筆">
        <div>
          <h2>重抽上一筆</h2>
          <p>
            {summary.redrawPending
              ? `第 ${summary.reservedSlot} 格正在重抽，請回舞台完成拆封。`
              : summary.opened.length === 0
                ? "本獎池還沒有已完成的抽獎。"
                : summary.canRedraw
                  ? `將第 ${summary.opened.at(-1)!.slotNumber} 格恢復包裝，由原收禮人重新拆封另一位合法提供者的照片。`
                  : "上一筆已無其他合法人選，須維持接棒循環。"}
          </p>
        </div>
        <button
          type="button"
          className="redraw-button"
          disabled={!summary.canRedraw || redrawBusy || pauseBusy}
          aria-busy={redrawBusy}
          onClick={() => void onRedraw()}
        >
          {redrawBusy ? "重抽處理中…" : "重抽上一筆"}
        </button>
      </section>
      {canReset ? (
        <section className="reset-zone" aria-labelledby="reset-zone-title">
          <div>
            <p className="reset-zone-kicker">Danger zone</p>
            <h2 id="reset-zone-title">重置整場活動</h2>
            <p>
              清除好禮物與壞禮物本輪結果、重新等待抽出起始收禮人並解除暫停。{BROWSER_DATA_MODE ? "已登記刪除的人員將移除，其餘名單與歷史稽核紀錄會保留。" : "參加者名單與歷史稽核紀錄會保留。"}
            </p>
          </div>
          <button
            ref={resetTriggerRef}
            type="button"
            className="reset-activity-button"
            onClick={onOpenReset}
          >
            重置活動
          </button>
        </section>
      ) : null}
      <div className="control-note" role="note">
        <strong>管理限制</strong>
        <span>
          可重抽本獎池最近一次已確認的結果。較早的接棒紀錄依序保留，重抽後請先完成原格拆封。
        </span>
      </div>
    </>
  );
}

function ResetActivityDialog({
  eventName,
  busy,
  error,
  restoreFocusRef,
  onCancel,
  onConfirm,
}: {
  eventName: string;
  busy: boolean;
  error: string;
  restoreFocusRef: React.RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  onConfirm: (confirmation: string) => Promise<void>;
}) {
  const [confirmation, setConfirmation] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(busy);
  const onCancelRef = useRef(onCancel);
  const matches = confirmation === eventName;

  useEffect(() => {
    busyRef.current = busy;
    onCancelRef.current = onCancel;
  }, [busy, onCancel]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const restoreTarget = restoreFocusRef.current;
    document.body.style.overflow = "hidden";
    cancelRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreTarget?.focus();
    };
  }, [restoreFocusRef]);

  return (
    <div className="reset-dialog-backdrop">
      <div
        ref={dialogRef}
        className="reset-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reset-dialog-title"
        aria-describedby="reset-dialog-description"
      >
        <p className="reset-zone-kicker">不可復原本輪結果</p>
        <h2 id="reset-dialog-title">確認重置活動</h2>
        <p id="reset-dialog-description">
          本輪所有抽獎結果將清除，兩個獎池需要重新抽出起始收禮人。{BROWSER_DATA_MODE ? "已登記刪除的人員將移除，其餘名單與歷史稽核紀錄會保留。" : "參加者名單及歷史稽核紀錄會保留。"}
        </p>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!matches || busy) return;
            void onConfirm(confirmation);
          }}
        >
          <label htmlFor="reset-confirmation">
            請輸入活動名稱 <strong>{eventName}</strong>
          </label>
          <input
            id="reset-confirmation"
            value={confirmation}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "reset-dialog-error" : undefined}
            onChange={(event) => setConfirmation(event.target.value)}
          />
          {error ? (
            <div
              id="reset-dialog-error"
              className="reset-dialog-error"
              role="alert"
            >
              {error}
            </div>
          ) : null}
          <div className="reset-dialog-actions">
            <button
              ref={cancelRef}
              type="button"
              disabled={busy}
              onClick={onCancel}
            >
              保留目前活動
            </button>
            <button
              type="submit"
              className="reset-confirm-button"
              disabled={!matches || busy}
              aria-busy={busy}
            >
              {busy ? "重置中…" : "清除並重置活動"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ExceptionsPanel({ data }: { data: AdminData }) {
  const policies = [
    [
      "臨時加入",
      "在參加者管理上傳姓名和照片。新成員會加入未結束的獎池，已結束的獎池於下一輪納入。",
    ],
    ["少帶禮物", "優先補入備用禮物；否則調整該池資格，不把欠繳算進庫存。"],
    ["第三擊斷線", "使用相同請求代碼查詢原結果，不產生第二筆抽獎。"],
    ["接棒無解", "阻止交易，顯示差額與可採取的補禮、資格調整或暫停方案。"],
  ];
  return (
    <>
      <SectionHeader
        title="例外處理中心"
        description="先停止新抽獎，再修正資料；已完成結果保留完整歷史。"
      />
      <section className="exception-status">
        <span className="exception-check" aria-hidden="true">
          ✓
        </span>
        <div>
          <h2>
            {data.health.blockingIssues.length
              ? "請先處理獎池資格"
              : "目前沒有阻擋項目"}
          </h2>
          <p>
            缺席 {data.health.absentParticipants} 人、欠繳{" "}
            {data.health.missingGifts} 份、待處理修正{" "}
            {data.health.pendingCorrections} 筆。
          </p>
          {data.health.blockingIssues.length > 0 && (
            <ul>
              {data.health.blockingIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
        <StatusTag
          value={data.health.blockingIssues.length > 0 ? "需要處理" : "可繼續"}
        />
      </section>
      <section className="admin-section-block">
        <div className="block-heading">
          <div>
            <h2>受控處理原則</h2>
            <p>以下動作在正式版會產生 AuditLog，且不能無痕改寫歷史。</p>
          </div>
        </div>
        <div className="policy-list">
          {policies.map(([title, description]) => (
            <article key={title}>
              <h3>{title}</h3>
              <p>{description}</p>
              <button type="button" disabled title="展示版尚未開放資料修正">
                正式後台開放
              </button>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

function RecordsPanel({
  data,
  pool,
  onPoolChange,
  canExport,
  onImported,
}: {
  data: AdminData;
  pool: GiftPool;
  onPoolChange: (pool: GiftPool) => void;
  canExport: boolean;
  onImported: () => void;
}) {
  return (
    <>
      <SectionHeader
        title="紀錄與匯出"
        description="抽獎紀錄只追加，不刪除；時間以台北時區顯示。"
        action={<PoolToggle pool={pool} onChange={onPoolChange} />}
      />
      <div className="export-strip">
        <div>
          <strong>{pool === "good" ? "好禮物" : "壞禮物"}庫存與分配</strong>
          <span>UTF-8 CSV，包含提供者、格子與抽獎者。</span>
        </div>
        {canExport && BROWSER_DATA_MODE ? (
          <button
            type="button"
            className="text-action"
            onClick={() => {
              const cell = (value: unknown) => {
                const text = String(value ?? "");
                return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
              };
              const rows = data.gifts
                .filter((g) => g.pool === pool)
                .map((g) =>
                  [
                    g.inventoryNumber,
                    g.provider.name,
                    pool === "good" ? "好禮物" : "壞禮物",
                    g.inventoryStatus,
                    g.assignmentStatus,
                    g.slotNumber,
                    g.drawerName,
                  ]
                    .map(cell)
                    .join(","),
                );
              downloadLocalFile(
                `christmas-${pool}-gifts.csv`,
                new Blob(
                  [
                    `\uFEFF${["禮物編號,提供者,獎池,庫存狀態,分配狀態,格子,抽獎者", ...rows].join("\r\n")}`,
                  ],
                  { type: "text/csv;charset=utf-8" },
                ),
              );
            }}
          >
            匯出 CSV
          </button>
        ) : canExport ? (
          <a href={`/api/admin/export?pool=${pool}`} download>
            匯出 CSV
          </a>
        ) : (
          <span className="export-disabled" role="note">
            僅管理員可匯出
          </span>
        )}
      </div>
      {BROWSER_DATA_MODE && <LocalBackupPanel onImported={onImported} />}
      <div className="admin-table-wrap audit-table">
        <table>
          <thead>
            <tr>
              <th scope="col">時間</th>
              <th scope="col">操作者</th>
              <th scope="col">動作</th>
              <th scope="col">目標</th>
              <th scope="col">內容</th>
              <th scope="col">結果</th>
            </tr>
          </thead>
          <tbody>
            {data.auditLogs.map((log) => (
              <tr key={log.id}>
                <td>{timeFormatter.format(new Date(log.createdAt))}</td>
                <td>{log.actor}</td>
                <td>{log.action}</td>
                <td>{log.target}</td>
                <td>{log.detail}</td>
                <td>
                  <StatusTag value={log.outcome} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.auditLogs.length === 0 ? (
          <div className="admin-empty">
            <strong>尚無抽獎紀錄</strong>
            <span>第三次戳破成功後，結果會出現在這裡。</span>
          </div>
        ) : null}
      </div>
    </>
  );
}
