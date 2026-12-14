import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import pageStyles from "./HomePage.module.css";
import styles from "./ProductWalkthrough.module.css";
import {
  WALK_SCENES,
  framesFor,
  rankedAuctionBids,
  rankedTenderOffers,
  sceneIndex,
  tabFromHash,
  type AuctionBid,
  type TenderOffer,
  type WalkFrame,
  type WalkScene,
  type WalkTab,
} from "./walkthroughModel";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Fine pointer + hover media: skip sticky touch “hover” pauses. */
function supportsHoverPause(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function stageState(
  scene: WalkScene,
  index: number,
): "now" | "done" | "upcoming" {
  const current = sceneIndex(scene);
  if (index < current) return "done";
  if (index === current) return "now";
  return "upcoming";
}

export function ProductWalkthrough() {
  const { t } = useTranslation(["home", "common"]);
  const router = useRouter();
  const numerals =
    (router.locale ?? "fa") === "fa"
      ? ["۱", "۲", "۳", "۴"]
      : ["1", "2", "3", "4"];
  const rootRef = useRef<HTMLElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);
  const reducedRef = useRef(false);
  const hoverPausedRef = useRef(false);
  const offscreenPausedRef = useRef(false);
  const remainingMsRef = useRef<number | null>(null);
  const tablistId = useId();
  const [tab, setTab] = useState<WalkTab>("auction");
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reduced, setReduced] = useState(false);

  const frames = framesFor(tab);
  const frame = frames[Math.min(frameIndex, frames.length - 1)];
  reducedRef.current = reduced;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      const next = media.matches;
      setReduced(next);
      if (next) {
        setPlaying(false);
        hoverPausedRef.current = false;
        offscreenPausedRef.current = false;
        remainingMsRef.current = null;
      }
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    function applyHash() {
      const next = tabFromHash(window.location.hash);
      if (!next) return;
      startedRef.current = true;
      remainingMsRef.current = null;
      offscreenPausedRef.current = false;
      setTab(next);
      setFrameIndex(0);
      setPlaying(!reducedRef.current && !hoverPausedRef.current);
    }
    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => window.removeEventListener("hashchange", applyHash);
  }, []);

  useEffect(() => {
    if (reduced) return;
    const node = rootRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.isIntersecting) {
          if (!startedRef.current && !reducedRef.current) {
            startedRef.current = true;
            setFrameIndex(0);
            remainingMsRef.current = null;
            // Eligible to start, but stay paused while the pointer is already inside.
            if (!hoverPausedRef.current) {
              setPlaying(true);
            }
            return;
          }
          if (offscreenPausedRef.current && !hoverPausedRef.current) {
            offscreenPausedRef.current = false;
            setPlaying(true);
          } else if (offscreenPausedRef.current && hoverPausedRef.current) {
            // Clear off-screen reason; hover still holds pause until leave.
            offscreenPausedRef.current = false;
          }
          return;
        }
        setPlaying((wasPlaying) => {
          if (wasPlaying) {
            offscreenPausedRef.current = true;
            return false;
          }
          if (hoverPausedRef.current) {
            // Already paused for hover; also mark off-screen so leave alone cannot resume.
            offscreenPausedRef.current = true;
          }
          return wasPlaying;
        });
      },
      { threshold: 0.45 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [reduced]);

  useEffect(() => {
    if (!playing || reduced) return;
    const delay = remainingMsRef.current ?? frame.durationMs;
    remainingMsRef.current = null;
    const startedAt = performance.now();
    let completed = false;
    const timer = window.setTimeout(() => {
      completed = true;
      setFrameIndex((current) => {
        if (current >= frames.length - 1) return 0;
        return current + 1;
      });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      if (!completed) {
        const elapsed = performance.now() - startedAt;
        remainingMsRef.current = Math.max(0, delay - elapsed);
      }
    };
  }, [playing, reduced, frameIndex, frame.durationMs, frames.length]);

  useEffect(() => {
    if (reduced) return;
    const player = playerRef.current;
    if (!player) return;

    function onPointerEnter() {
      if (reducedRef.current || !supportsHoverPause()) return;
      hoverPausedRef.current = true;
      setPlaying(false);
    }

    function onPointerLeave() {
      if (!hoverPausedRef.current) return;
      // Clear only the hover pause reason.
      hoverPausedRef.current = false;
      if (reducedRef.current) return;
      if (offscreenPausedRef.current) return;
      if (!startedRef.current) return;
      setPlaying(true);
    }

    player.addEventListener("pointerenter", onPointerEnter);
    player.addEventListener("pointerleave", onPointerLeave);
    return () => {
      player.removeEventListener("pointerenter", onPointerEnter);
      player.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [reduced]);

  function selectTab(next: WalkTab) {
    startedRef.current = true;
    remainingMsRef.current = null;
    offscreenPausedRef.current = false;
    setTab(next);
    setFrameIndex(0);
    setPlaying(!prefersReducedMotion() && !hoverPausedRef.current);
    const hash = next === "auction" ? "#sample-auction" : "#sample-tender";
    if (window.location.hash !== hash) {
      window.history.replaceState(null, "", hash);
    }
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const order: WalkTab[] = ["auction", "tender"];
    const current = order.indexOf(tab);
    const rtl = document.documentElement.dir === "rtl";
    let nextIndex = current;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const forward = event.key === "ArrowRight" ? !rtl : rtl;
      nextIndex = forward
        ? (current + 1) % order.length
        : (current - 1 + order.length) % order.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = order.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const next = order[nextIndex];
    selectTab(next);
    document.getElementById(tabButtonId(next))?.focus();
  }

  const activeTabId = tabButtonId(tab);

  return (
    <section
      ref={rootRef}
      id="walkthrough"
      className={`${pageStyles.sectionBand} ${pageStyles.sectionBandMuted}`}
      aria-labelledby="walkthrough-title"
    >
      <span id="sample-auction" className={styles.hashAnchor} />
      <span id="sample-tender" className={styles.hashAnchor} />
      <div className={pageStyles.section}>
        <p className={styles.badge}>{t("walkBadge")}</p>
        <h2 id="walkthrough-title" className={pageStyles.sectionTitle}>
          {t("walkTitle")}
        </h2>
        <p className={pageStyles.sectionLead}>{t("walkLead")}</p>

        <div ref={playerRef} className={styles.player}>
          <div
            id={tablistId}
            className={styles.tabs}
            role="tablist"
            aria-label={t("walkTabsLabel")}
          >
            {(["auction", "tender"] as const).map((item) => {
              const selected = tab === item;
              return (
                <button
                  key={item}
                  id={tabButtonId(item)}
                  type="button"
                  role="tab"
                  className={`${styles.tab} ${item === "auction" ? styles.tabAuction : styles.tabTender} ${selected ? styles.tabSelected : ""}`}
                  aria-selected={selected}
                  aria-controls="walk-panel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => selectTab(item)}
                  onKeyDown={onTabKeyDown}
                >
                  {t(item === "auction" ? "walkTabAuction" : "walkTabTender")}
                </button>
              );
            })}
          </div>

          <div
            id="walk-panel"
            role="tabpanel"
            aria-labelledby={activeTabId}
            className={styles.panel}
            data-scene={frame.scene}
            data-focus={frame.focus}
            data-playing={playing ? "true" : "false"}
            data-reduced={reduced ? "true" : "false"}
          >
            {reduced ? (
              <ol className={styles.storyboard}>
                {frames.map((item, index) => (
                  <li key={`${item.calloutKey}-${index}`} className={styles.storyItem}>
                    <article id={index === 0 ? "walk-story-0" : undefined}>
                      <StageList
                        scene={item.scene}
                        numerals={numerals}
                        t={t}
                      />
                      <SceneView
                        tab={tab}
                        frame={item}
                        t={t}
                        numerals={numerals}
                        staticCallout
                      />
                    </article>
                  </li>
                ))}
              </ol>
            ) : (
              <>
                <StageList
                  scene={frame.scene}
                  numerals={numerals}
                  t={t}
                />
                <SceneView
                  tab={tab}
                  frame={frame}
                  t={t}
                  numerals={numerals}
                />
                <p className={styles.liveAssist} aria-live="polite">
                  {t(`walkStage_${frame.scene}`)}. {t(frame.calloutKey)}
                </p>
              </>
            )}
          </div>

          {reduced ? (
            <div className={styles.controls}>
              <p className={styles.reducedNote}>{t("walkReducedNote")}</p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function tabButtonId(tab: WalkTab): string {
  return tab === "auction" ? "walk-tab-auction" : "walk-tab-tender";
}

function StageList({
  scene,
  numerals,
  t,
}: {
  scene: WalkScene;
  numerals: string[];
  t: (key: string) => string;
}) {
  return (
    <ol className={styles.stages} aria-label={t("walkStagesLabel")}>
      {WALK_SCENES.map((item, index) => {
        const state = stageState(scene, index);
        return (
          <li
            key={item}
            className={`${styles.stage} ${state === "now" ? styles.stageNow : ""} ${state === "done" ? styles.stageDone : ""}`}
            aria-current={state === "now" ? "step" : undefined}
          >
            <span className={styles.stageIndex}>{numerals[index]}</span>
            <span>{t(`walkStage_${item}`)}</span>
            <span className={styles.stageState}>
              {t(
                state === "now"
                  ? "walkStageNow"
                  : state === "done"
                    ? "walkStageDone"
                    : "walkStageUpcoming",
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SceneView({
  tab,
  frame,
  t,
  numerals,
  staticCallout = false,
}: {
  tab: WalkTab;
  frame: WalkFrame;
  t: (key: string) => string;
  numerals: string[];
  staticCallout?: boolean;
}) {
  return (
    <div className={`${styles.mock} ${tab === "auction" ? styles.mockAuction : styles.mockTender}`}>
      <div className={styles.mockBar}>
        <span>{t("common:appName")}</span>
        <span>{t(tab === "auction" ? "walkTabAuction" : "walkTabTender")}</span>
      </div>
      {tab === "auction" ? (
        <AuctionScene
          frame={frame}
          t={t}
          numerals={numerals}
          staticCallout={staticCallout}
        />
      ) : (
        <TenderScene
          frame={frame}
          t={t}
          numerals={numerals}
          staticCallout={staticCallout}
        />
      )}
    </div>
  );
}

function Callout({
  text,
  active,
}: {
  text: string;
  active: boolean;
}) {
  if (!active) return null;
  return (
    <aside className={styles.callout} aria-hidden="true">
      <span className={styles.calloutMark} aria-hidden="true" />
      <p className={styles.calloutText}>{text}</p>
    </aside>
  );
}

function OpportunityCard({
  focused,
  children,
}: {
  focused: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`${styles.card} ${focused ? styles.cardFocus : styles.cardDim}`}
      data-walk-card="opportunity"
    >
      {children}
    </div>
  );
}

function StatusCard({
  focused,
  label,
}: {
  focused: boolean;
  label: string;
}) {
  return (
    <div
      className={`${styles.card} ${styles.statusCard} ${focused ? styles.cardFocus : styles.cardDim}`}
      data-walk-card="status"
    >
      <span className={styles.statusLabel}>{label}</span>
    </div>
  );
}

function AuctionScene({
  frame,
  t,
  numerals,
  staticCallout,
}: {
  frame: WalkFrame;
  t: (key: string) => string;
  numerals: string[];
  staticCallout: boolean;
}) {
  const ranked = rankedAuctionBids(frame.visible);
  const callout = t(frame.calloutKey);
  void staticCallout;

  return (
    <div className={styles.scene}>
      <OpportunityCard focused={frame.focus === "opportunity"}>
        <p className={styles.context}>
          <span>{t("walkAuctionCommodity")}</span>
          <span>{t("walkAuctionQty")}</span>
          <span>{t("walkAuctionDelivery")}</span>
          <span>{t("walkAuctionBase")}</span>
        </p>
        <p className={styles.spec}>{t("walkAuctionSpec")}</p>
      </OpportunityCard>
      <Callout text={callout} active={frame.focus === "opportunity"} />

      {frame.scene !== "published" ? (
        <>
          <ol className={styles.rows}>
            {ranked.map((bid, index) => (
              <AuctionOfferBlock
                key={bid.id}
                bid={bid}
                rank={index + 1}
                frame={frame}
                t={t}
                numerals={numerals}
                callout={callout}
              />
            ))}
          </ol>
          {(frame.scene === "closed" || frame.scene === "result") && (
            <>
              <StatusCard focused={frame.focus === "status"} label={t("walkStatusClosed")} />
              <Callout text={callout} active={frame.focus === "status"} />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function AuctionOfferBlock({
  bid,
  rank,
  frame,
  t,
  numerals,
  callout,
}: {
  bid: AuctionBid;
  rank: number;
  frame: WalkFrame;
  t: (key: string) => string;
  numerals: string[];
  callout: string;
}) {
  const focused = frame.focus === bid.id;
  const isTop = rank === 1;
  const winner = frame.scene === "result" && bid.id === "p31";
  const rankLabel =
    frame.scene === "result"
      ? null
      : isTop
        ? t("walkTagTopAuction")
        : t("walkTagRank").replace("{{rank}}", numerals[rank - 1] ?? String(rank));

  return (
    <li className={styles.rowItem}>
      <div
        className={`${styles.card} ${styles.row} ${focused ? styles.cardFocus : styles.cardDim} ${winner ? styles.rowWinner : ""}`}
        data-walk-card={bid.id}
      >
        <span className={`ltr-isolate ${styles.alias}`}>{t(bid.aliasKey)}</span>
        <span>{t(bid.priceKey)}</span>
        <span>{t(bid.qtyKey)}</span>
        {rankLabel ? <Tag>{rankLabel}</Tag> : null}
        {winner ? <Tag emphasis="winner">{t("walkTagWinner")}</Tag> : null}
      </div>
      <Callout text={callout} active={focused} />
    </li>
  );
}

function TenderScene({
  frame,
  t,
  numerals,
  staticCallout,
}: {
  frame: WalkFrame;
  t: (key: string) => string;
  numerals: string[];
  staticCallout: boolean;
}) {
  const ranked = rankedTenderOffers(frame.visible);
  const callout = t(frame.calloutKey);
  void staticCallout;

  return (
    <div className={styles.scene}>
      <OpportunityCard focused={frame.focus === "opportunity"}>
        <p className={styles.context}>
          <span>{t("walkTenderCommodity")}</span>
          <span>{t("walkTenderQty")}</span>
          <span>{t("walkTenderDelivery")}</span>
          <span>{t("walkTenderBase")}</span>
        </p>
        <p className={styles.spec}>{t("walkTenderSpec")}</p>
      </OpportunityCard>
      <Callout text={callout} active={frame.focus === "opportunity"} />

      {frame.scene !== "published" ? (
        <>
          <ol className={styles.rows}>
            {ranked.map((offer, index) => (
              <TenderOfferBlock
                key={offer.id}
                offer={offer}
                rank={index + 1}
                frame={frame}
                t={t}
                numerals={numerals}
                callout={callout}
              />
            ))}
          </ol>
          {(frame.scene === "closed" || frame.scene === "result") && (
            <>
              <StatusCard focused={frame.focus === "status"} label={t("walkStatusClosed")} />
              <Callout text={callout} active={frame.focus === "status"} />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

function TenderOfferBlock({
  offer,
  rank,
  frame,
  t,
  numerals,
  callout,
}: {
  offer: TenderOffer;
  rank: number;
  frame: WalkFrame;
  t: (key: string) => string;
  numerals: string[];
  callout: string;
}) {
  const focused = frame.focus === offer.id;
  const isTop = rank === 1;
  const winner = frame.scene === "result" && offer.id === "s08";
  const rankLabel =
    frame.scene === "result"
      ? null
      : isTop
        ? t("walkTagTopTender")
        : t("walkTagRank").replace("{{rank}}", numerals[rank - 1] ?? String(rank));

  return (
    <li className={styles.rowItem}>
      <div
        className={`${styles.card} ${styles.row} ${focused ? styles.cardFocus : styles.cardDim} ${winner ? styles.rowWinner : ""}`}
        data-walk-card={offer.id}
      >
        <span className={`ltr-isolate ${styles.alias}`}>{t(offer.aliasKey)}</span>
        <span>{t(offer.priceKey)}</span>
        <span>{t(offer.qtyKey)}</span>
        {rankLabel ? <Tag>{rankLabel}</Tag> : null}
        {winner ? <Tag emphasis="winner">{t("walkTagWinner")}</Tag> : null}
      </div>
      <Callout text={callout} active={focused} />
    </li>
  );
}

function Tag({
  children,
  emphasis,
}: {
  children: string;
  emphasis?: "winner";
}) {
  return (
    <span
      className={`${styles.tag} ${emphasis === "winner" ? styles.tagWinner : ""}`}
    >
      {children}
    </span>
  );
}
