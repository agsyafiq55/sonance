import { memo } from "react";
import "./header.css";

interface HeaderProps {
  /** What the prompt is "running", e.g. "tune --auto". Empty at rest. */
  command: string;
}

/** Terminal window chrome and the shell prompt, as on yung-bepis. */
export const Header = memo(function Header({ command }: HeaderProps) {
  return (
    <header className="topbar">
      {/* Window chrome: lights, title, size. Decorative. */}
      <div className="titlebar" aria-hidden="true">
        <div className="frame titlebar__bar">
          <span className="titlebar__lights">
            <i />
            <i />
            <i />
          </span>
          <span className="titlebar__title">sonance — zsh — ~/tune</span>
          <span className="titlebar__size">80×24</span>
        </div>
      </div>
      <div className="frame prompt">
        <h1 className="prompt__line">
          <span className="sr-only">sonance, a guitar tuner</span>
          <span className="prompt__user" aria-hidden="true">
            sonance
          </span>
          <span className="prompt__home" aria-hidden="true">
            :~
          </span>
          <span className="prompt__path" aria-hidden="true">
            /tune
          </span>
          <span className="prompt__sign" aria-hidden="true">
            {" %"}
          </span>
          {command && (
            <span className="prompt__cmd" aria-hidden="true">
              {` ${command}`}
            </span>
          )}
          <span className="cursor" aria-hidden="true" />
        </h1>
      </div>
    </header>
  );
});
