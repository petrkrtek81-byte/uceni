import React from "react";
import type { Solution } from "../lib/hints";

/** Předem napsaný postup po krocích. */
export const Steps: React.FC<{ list: Solution[] }> = ({ list }) => (
  <div className="steps">
    {list.map(({ id, steps }) => (
      <section key={id}>
        <h4>Postup k úloze {id}</h4>
        <ol>
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
    ))}
  </div>
);
