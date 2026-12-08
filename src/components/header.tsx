import { memo } from "react";
import "./header.css";

/** The name, and where the source lives. */
export const Header = memo(function Header() {
  return (
    <header className="frame topbar">
      <h1 className="topbar__name">
        sonance <span className="topbar__tag">guitar tuner</span>
      </h1>
      <a className="topbar__src mono" href="https://github.com/agsyafiq55/sonance" rel="noopener">
        source
      </a>
    </header>
  );
});
