import { memo } from "react";
import "./header.css";

/** The name, small and out of the way: the tuner is the loud thing. */
export const Header = memo(function Header() {
  return (
    <header className="frame topbar">
      <h1 className="topbar__name">
        sonance<span className="sr-only"> guitar tuner</span>
      </h1>
    </header>
  );
});
