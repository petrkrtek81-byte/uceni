import React, { useEffect, useState } from "react";
import { AdSlot } from "../components/AdSlot";
import { expected, type Wait } from "../lib/eta";

function remaining(left: number): string {
  if (left <= 0) return "Ještě chvilku, už to bude";
  if (left > 90) return `Zbývá asi ${Math.ceil(left / 60)} min`;
  // Po pěti sekundách, ať odhad nepůsobí přesněji, než je.
  return `Zbývá asi ${left > 10 ? Math.ceil(left / 5) * 5 : Math.ceil(left)} s`;
}

/** Odpočet při čekání na AI a pod ním místo pro reklamu. */
export const Waiting: React.FC<{ kind: Wait; startedAt: number; children: React.ReactNode }> = ({
  kind,
  startedAt,
  children,
}) => {
  const [total] = useState(() => expected(kind));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const gone = Math.max(0, (now - startedAt) / 1000);
  // Po vypršení odhadu se proužek zastaví těsně před koncem.
  const part = Math.min(gone / total, 0.96);
  return (
    <div className="waiting">
      <div role="status">{children}</div>
      <div className="wait-bar" aria-hidden>
        <i style={{ scale: `${part} 1` }} />
      </div>
      <p className="wait-time" role="timer">
        {remaining(total - gone)}
      </p>
      <AdSlot />
    </div>
  );
};
