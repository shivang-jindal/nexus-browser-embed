/* Temporary icon gallery - removed after the visual check. */
import React from "react";
import { createRoot } from "react-dom/client";
import * as icons from "../src/components/icons";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <div className="grid">
    {Object.entries(icons).map(([name, Icon]) => (
      <div className="cell" key={name}>
        <Icon size={32} className="big" />
        <Icon size={16} className="big" />
        <span>{name.replace("Icon", "")}</span>
      </div>
    ))}
  </div>,
);
