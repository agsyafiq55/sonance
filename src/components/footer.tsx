import { memo } from "react";
import "./footer.css";

/** Where the source lives. */
export const Footer = memo(function Footer() {
  return (
    <footer className="frame footer mono">
      <a href="https://github.com/agsyafiq55/sonance" rel="noopener">
        github.com/agsyafiq55/sonance
      </a>
    </footer>
  );
});
