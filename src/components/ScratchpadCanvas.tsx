import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Eraser,
  Loader2,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { callGeminiTutor } from "../lib/supabase";
import type { Question } from "../types";
import { MathText } from "./MathText";

export interface Stroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  size: number;
  isEraser: boolean;
}

interface ScratchpadCanvasProps {
  question: Question;
  strokes: Stroke[];
  onStrokesChange: (strokes: Stroke[]) => void;
  onClose: () => void;
}

const PEN_COLORS = [
  { label: "Černá", value: "#0f172a" },
  { label: "Modrá", value: "#2563eb" },
  { label: "Červená", value: "#dc2626" },
];

export const ScratchpadCanvas: React.FC<ScratchpadCanvasProps> = ({
  question,
  strokes,
  onStrokesChange,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const isDrawingRef = useRef(false);

  const [penColor, setPenColor] = useState("#0f172a");
  const [isEraser, setIsEraser] = useState(false);
  const [redoStack, setRedoStack] = useState<Stroke[]>([]);
  const [showTaskPreview, setShowTaskPreview] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const drawStrokeOnCtx = useCallback((ctx: CanvasRenderingContext2D, stroke: Stroke) => {
    if (stroke.points.length === 0) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = stroke.size;

    if (stroke.isEraser) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = stroke.color;
    }

    ctx.beginPath();
    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.arc(p.x, p.y, stroke.size / 2, 0, Math.PI * 2);
      ctx.fillStyle = stroke.isEraser ? "rgba(0,0,0,1)" : stroke.color;
      ctx.fill();
    } else {
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length - 1; i++) {
        const midX = (stroke.points[i].x + stroke.points[i + 1].x) / 2;
        const midY = (stroke.points[i].y + stroke.points[i + 1].y) / 2;
        ctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  const redrawAll = useCallback(
    (list: Stroke[], active?: Stroke | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.scale(dpr, dpr);

      for (const s of list) {
        drawStrokeOnCtx(ctx, s);
      }
      if (active) {
        drawStrokeOnCtx(ctx, active);
      }
      ctx.restore();
    },
    [drawStrokeOnCtx],
  );

  useEffect(() => {
    const resize = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      redrawAll(strokes, activeStrokeRef.current);
    };

    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [redrawAll, strokes]);

  useEffect(() => {
    redrawAll(strokes, activeStrokeRef.current);
  }, [strokes, redrawAll]);

  const getRelativePoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getRelativePoint(e);
    activeStrokeRef.current = {
      points: [pt],
      color: penColor,
      size: isEraser ? 22 : 3,
      isEraser,
    };
    redrawAll(strokes, activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    const pt = getRelativePoint(e);
    activeStrokeRef.current.points.push(pt);
    redrawAll(strokes, activeStrokeRef.current);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    setRedoStack([]);
    onStrokesChange([...strokes, completed]);
  };

  const handleUndo = () => {
    if (strokes.length === 0) return;
    const last = strokes[strokes.length - 1];
    setRedoStack((prev) => [...prev, last]);
    onStrokesChange(strokes.slice(0, -1));
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    onStrokesChange([...strokes, next]);
  };

  const handleClear = () => {
    if (strokes.length === 0) return;
    setRedoStack([]);
    onStrokesChange([]);
  };

  const exportWhiteBgPngBase64 = (): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const offscreen = document.createElement("canvas");
    offscreen.width = canvas.width;
    offscreen.height = canvas.height;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);
    ctx.drawImage(canvas, 0, 0);
    return offscreen.toDataURL("image/png");
  };

  const handleCheckCanvas = async () => {
    const imageBase64 = exportWhiteBgPngBase64();
    if (!imageBase64) return;
    setAiLoading(true);
    setAiError(null);
    setAiFeedback(null);

    try {
      const res = await callGeminiTutor({
        action: "check_canvas",
        subject: question.subject,
        question_text: question.question_text,
        correct_answer: question.correct_answer,
        image_base64: imageBase64,
      });
      setAiFeedback(res.reply);
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : "Nepodařilo se zkontrolovat postup přes AI.",
      );
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      {/* Top Bar */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 py-2.5 shadow-xs backdrop-blur-sm sm:px-5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Zpět k úloze</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTaskPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-200"
          >
            <span>Zadání</span>
            {showTaskPreview ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>

        <button
          type="button"
          onClick={handleCheckCanvas}
          disabled={aiLoading}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:from-indigo-700 hover:to-violet-700 disabled:opacity-60"
        >
          {aiLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          <span>{aiLoading ? "Kontroluji..." : "✨ Zkontrolovat postup"}</span>
        </button>
      </header>

      {/* Collapsible Task Preview */}
      {showTaskPreview && (
        <div className="relative z-10 max-h-60 overflow-y-auto border-b border-indigo-100 bg-indigo-50/60 px-4 py-3 text-sm text-slate-800 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700">
              <span>{question.topic_tag}</span>
              <span>•</span>
              <span>{question.source_year}</span>
            </div>
            <div className="text-sm sm:text-base">
              <MathText text={question.question_text} />
            </div>
            {question.diagram_svg && (
              <div
                className="diagram-container rounded-2xl bg-white p-3 border border-indigo-100"
                dangerouslySetInnerHTML={{ __html: question.diagram_svg }}
              />
            )}
          </div>
        </div>
      )}

      {/* Drawing Surface */}
      <div ref={containerRef} className="graph-paper-bg relative flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="block h-full w-full cursor-crosshair touch-none"
        />

        {/* AI Feedback Overlay */}
        {(aiFeedback || aiError) && (
          <div className="absolute right-3 top-3 left-3 z-20 mx-auto max-w-xl rounded-3xl border border-indigo-200 bg-white/95 p-4 shadow-xl backdrop-blur-md sm:p-5">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-indigo-700">
                <Sparkles className="h-4 w-4" />
                <span>AI kontrola postupu</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAiFeedback(null);
                  setAiError(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {aiError ? (
              <p className="text-sm font-medium text-rose-600">{aiError}</p>
            ) : (
              <div className="max-h-60 overflow-y-auto text-sm text-slate-800">
                <MathText text={aiFeedback || ""} />
              </div>
            )}
          </div>
        )}

        {/* Bottom Floating Toolbar */}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-3">
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-md sm:gap-2">
            {PEN_COLORS.map((c) => {
              const active = !isEraser && penColor === c.value;
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => {
                    setIsEraser(false);
                    setPenColor(c.value);
                  }}
                  title={c.label}
                  aria-label={c.label}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl transition ${
                    active ? "bg-indigo-50 ring-2 ring-indigo-500" : "hover:bg-slate-100"
                  }`}
                >
                  <span
                    className="h-5 w-5 rounded-full border border-black/15"
                    style={{ backgroundColor: c.value }}
                  />
                </button>
              );
            })}

            <div className="mx-1 h-6 w-px bg-slate-200" />

            <button
              type="button"
              onClick={() => setIsEraser((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                isEraser
                  ? "bg-indigo-600 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
              title="Guma"
            >
              <Eraser className="h-4 w-4" />
              <span className="hidden sm:inline">Guma</span>
            </button>

            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-35"
              title="Zpět"
            >
              <Undo2 className="h-4 w-4" />
              <span className="hidden sm:inline">Zpět</span>
            </button>

            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-35"
              title="Znovu"
            >
              <Redo2 className="h-4 w-4" />
              <span className="hidden sm:inline">Znovu</span>
            </button>

            <button
              type="button"
              onClick={handleClear}
              disabled={strokes.length === 0}
              className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-35"
              title="Smazat vše"
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">Smazat vše</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
