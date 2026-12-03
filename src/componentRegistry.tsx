"use client";

/**
 * componentRegistry — 注册所有可在 VideoPreviewRenderer 里直接渲染的 React 组件。
 *
 * 每个组件接收：
 *   frame            — 相对帧（0 = el.from）
 *   durationInFrames — el.duration
 *   fps              — config.fps
 *   ...props         — ComponentElement.props 里的字段
 *
 * 背景必须是透明的（不设 background），才能与下层视频正确叠加。
 */

import type { ReactNode } from "react";

export interface ComponentProps {
  frame: number;
  durationInFrames: number;
  fps: number;
  [key: string]: unknown;
}

// ── 缓动函数 ──────────────────────────────────────────────────────────────────

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
}

function easeInOutQuad(t: number) {
  const n = Math.min(1, Math.max(0, t));
  return n < 0.5 ? 2 * n * n : 1 - Math.pow(-2 * n + 2, 2) / 2;
}

// ── 测试动画 1：数据仪表盘叠加（透明背景，底部居中）────────────────────────────
//
//   ┌──────────────────────────────────────┐
//   │  ◉  指标名称            数值          │  ← 玻璃拟态半透明卡片
//   │  ████████████░░░░  74%               │
//   │  ████████░░░░░░░░  55%               │
//   │  ████░░░░░░░░░░░░  30%               │
//   └──────────────────────────────────────┘
//   背景区域外 → 完全透明 → 视频穿透可见

function DataOverlay({ frame, durationInFrames }: ComponentProps): ReactNode {
  const SLIDE_IN = 18;  // frames
  const SLIDE_OUT = 18;
  const holdStart = SLIDE_IN;
  const holdEnd = durationInFrames - SLIDE_OUT;

  // 滑入：0→SLIDE_IN
  const inT = easeOutCubic(frame / SLIDE_IN);
  // 滑出：holdEnd→durationInFrames
  const outT = frame > holdEnd ? easeInOutQuad((frame - holdEnd) / SLIDE_OUT) : 0;

  const translateY = (1 - inT) * 60 + outT * 60; // px, slides up from bottom
  const opacity = inT * (1 - outT);

  // 三条数据条，每条在入场后 0.3s（≈9帧）延迟逐渐填充
  const bars = [
    { label: "转化率", value: 0.74, color: "#6366f1" },
    { label: "留存率", value: 0.55, color: "#22d3ee" },
    { label: "增长率", value: 0.30, color: "#a78bfa" },
  ];

  const dataT = Math.max(0, (frame - SLIDE_IN - 6) / 30); // 数据条填充进度

  // Fills the element's bounding box (positioned by el.x/y/w/h in VideoPreviewRenderer)
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        background: "transparent",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        paddingBottom: 16,
        overflow: "hidden",
        opacity,
        transform: `translateY(${translateY}px)`,
      }}
    >
      {/* 玻璃拟态卡片 — 半透明，下层视频透过 */}
      <div
        style={{
          background: "rgba(10, 10, 20, 0.72)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          border: "1px solid rgba(255,255,255,0.10)",
          borderRadius: 16,
          padding: "20px 28px",
          minWidth: 340,
          boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
        }}
      >
        {/* 标题行 */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
          <div style={{
            width: 8, height: 8, borderRadius: "50%",
            background: "#6366f1",
            boxShadow: "0 0 8px #6366f1",
          }} />
          <span style={{ color: "rgba(255,255,255,0.9)", fontSize: 13, fontWeight: 600, letterSpacing: "0.06em" }}>
            实时数据分析
          </span>
          <div style={{ flex: 1 }} />
          <span style={{ color: "rgba(255,255,255,0.35)", fontSize: 11 }}>Q2 · 2026</span>
        </div>

        {/* 数据条 */}
        {bars.map(({ label, value, color }, i) => {
          const delay = i * 8;
          const barT = easeOutCubic(Math.max(0, Math.min(1, (dataT * 30 - delay) / 20)));
          const pct = Math.round(value * 100 * barT);

          return (
            <div key={label} style={{ marginBottom: i < bars.length - 1 ? 12 : 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                <span style={{ color: "rgba(255,255,255,0.55)", fontSize: 12 }}>{label}</span>
                <span style={{ color, fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  {pct}%
                </span>
              </div>
              {/* 轨道 */}
              <div style={{
                height: 5,
                background: "rgba(255,255,255,0.08)",
                borderRadius: 99,
                overflow: "hidden",
              }}>
                {/* 填充条 */}
                <div style={{
                  height: "100%",
                  width: `${value * 100 * barT}%`,
                  background: `linear-gradient(90deg, ${color}aa, ${color})`,
                  borderRadius: 99,
                  transition: "width 0ms", // 由 frame 控制，不需要 CSS transition
                  boxShadow: `0 0 6px ${color}88`,
                }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 测试动画 2：环形进度计数器（右上角水印风格）────────────────────────────────

function RingCounter({ frame, durationInFrames }: ComponentProps): ReactNode {
  const progress = easeInOutQuad(Math.min(frame / (durationInFrames * 0.8), 1));
  const value = Math.round(progress * 100);

  const R = 38;
  const STROKE = 5;
  const circumference = 2 * Math.PI * R;
  const dashOffset = circumference * (1 - progress);

  const fadeIn = easeOutCubic(Math.min(frame / 15, 1));
  const fadeOut = frame > durationInFrames - 15
    ? 1 - easeOutCubic((durationInFrames - frame) / 15)
    : 0;

  // Fills the element's bounding box (positioned by el.x/y/w/h in VideoPreviewRenderer)
  return (
    <div style={{
      width: "100%",
      height: "100%",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      opacity: fadeIn * (1 - fadeOut),
      pointerEvents: "none",
      background: "transparent",
    }}>
      {/* 半透明背景圆 */}
      <div style={{
        position: "relative",
        width: 100,
        height: 100,
        background: "rgba(10,10,20,0.65)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        borderRadius: "50%",
        border: "1px solid rgba(255,255,255,0.08)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}>
        {/* SVG 环形 */}
        <svg
          width={100}
          height={100}
          style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }}
        >
          {/* 轨道 */}
          <circle
            cx={50} cy={50} r={R}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={STROKE}
          />
          {/* 进度弧 */}
          <circle
            cx={50} cy={50} r={R}
            fill="none"
            stroke="#6366f1"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            filter="url(#glow)"
          />
          <defs>
            <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="2" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
        </svg>
        {/* 数值 */}
        <div style={{ textAlign: "center", zIndex: 1 }}>
          <div style={{
            color: "#fff",
            fontSize: 20,
            fontWeight: 800,
            lineHeight: 1,
            fontVariantNumeric: "tabular-nums",
          }}>
            {value}
          </div>
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: 9, marginTop: 2, letterSpacing: "0.05em" }}>
            SCORE
          </div>
        </div>
      </div>
    </div>
  );
}

// ── 注册表 ────────────────────────────────────────────────────────────────────

export const componentRegistry: Record<
  string,
  (props: ComponentProps) => ReactNode
> = {
  "data-overlay": DataOverlay,
  "ring-counter": RingCounter,
};
