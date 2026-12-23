// The interface around the canvas.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Board, isMac } from "./board.js";
import * as S from "./scene.js";
import { download, flowchartToElements, fromLink, openFile, pickFile, toCanvas, toLink, toPng, toSvg, writeDrawing } from "./files.js";
import { parseRoom, roomsReady } from "./room.js";
import { Icon, LogoMark } from "./icons.jsx";
import { LANGUAGES, setLanguage, t } from "./i18n.js";

const board = new Board();
const MOD = isMac ? "Cmd" : "Ctrl";
const ALT = isMac ? "Option" : "Alt";
const useBoard = () => (useSyncExternalStore(board.subscribe, board.snapshot), board);
const cx = (...names) => names.filter(Boolean).join(" ");

const TOOLS = [
  ["selection", "Selection", "V", "1"],
  ["rectangle", "Rectangle", "R", "2"],
  ["diamond", "Diamond", "D", "3"],
  ["ellipse", "Ellipse", "O", "4"],
  ["arrow", "Arrow", "A", "5"],
  ["line", "Line", "L", "6"],
  ["freedraw", "Draw", "P", "7"],
  ["text", "Text", "T", "8"],
  ["note", "Sticky note", "N"],
  ["eraser", "Eraser", "E", "0"],
];
const FILLABLE = ["selection", "rectangle", "diamond", "ellipse", "arrow", "line"];
const TOOL_NAMES = Object.fromEntries(TOOLS.map(([id, name]) => [id, name]));

const NEEDS_SERVER = "This needs an online service, which this copy doesn't have.";
const roomError = (error) => (/permission/i.test(error.message) ? "The online database refused. Its access rules may not be set up yet." : /firebase|fetch|import/i.test(error.message) ? "Couldn't reach the online database. Try again in a moment." : error.message);
const PLACEHOLDER = "This is a placeholder. Add your own link here.";

// ---------------------------------------------------------------- actions shared by menus, shortcuts and the palette

function fileName(extension) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `Untitled-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.${extension}`;
}

async function openDrawing(file) {
  file ??= await pickFile(".sketchboard,.excalidraw,.json,.png,.svg");
  if (!file) return;
  try {
    board.load(await openFile(file));
  } catch {
    board.notify("Couldn't open that file. It doesn't contain a drawing.");
  }
}

async function insertPicture() {
  const file = await pickFile("image/*");
  if (file) board.addPicture(file);
}

function act(name) {
  if (name === "open") return openDrawing();
  if (name === "image") return insertPicture();
  if (name === "save") return download(new Blob([writeDrawing(board.els, board.background)], { type: "application/json" }), fileName("sketchboard"));
  if (name === "search") return board.set({ sidebar: "search" });
  board.set({ dialog: { kind: name } });
}

// ---------------------------------------------------------------- small parts

/** Call `close` on a press outside `ref` or on Escape. */
function useDismiss(ref, open, close) {
  useEffect(() => {
    if (!open) return;
    const press = (e) => !ref.current?.contains(e.target) && !e.target.closest?.(".popover") && close();
    const key = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", key, true);
    };
  });
}

function menuKeys(e) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || e.target.tagName === "SELECT") return;
  e.preventDefault();
  const items = [...e.currentTarget.querySelectorAll("[role=menuitem]")];
  const at = items.indexOf(document.activeElement);
  const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
  items.at(next % items.length)?.focus();
}

function Menu({ className, button, triggerClass, label, labelId, title, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useDismiss(ref, open, () => setOpen(false));
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className={cx("menu-trigger", triggerClass, open && "open")} aria-haspopup="menu" aria-expanded={open} aria-label={label} aria-labelledby={labelId} title={title} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {labelId && <span hidden id={labelId}>{t("Menu")}</span>}
      {open && (
        <div className={cx("menu island", className)} role="menu" onKeyDown={menuKeys}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function Item({ icon, children, keys, onClick, highlight, badge, checked, danger }) {
  return (
    <button type="button" role="menuitem" className={cx("item", highlight && "highlight", danger && "danger")} onClick={onClick}>
      {icon !== undefined && <span className="item-icon">{icon && <Icon name={icon} />}</span>}
      {checked !== undefined && <span className="item-icon">{checked && <Icon name="check" />}</span>}
      <span className="item-text">{children}</span>
      {keys && <span className="item-keys">{keys}</span>}
      {badge && <span className="badge">{badge}</span>}
    </button>
  );
}

function Radios({ options, value, onChange, name, label }) {
  return (
    <div className="radios" role="radiogroup" aria-label={label}>
      {options.map(([v, content, title]) => (
        <label key={v} className={cx("radio", v === value && "active")} title={title}>
          <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} aria-label={title} />
          {content}
        </label>
      ))}
    </div>
  );
}

function Modal({ width, title, className, onClose, children }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={cx("modal", className)}
      style={{ "--max-width": width }}
      aria-label={title}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onPointerDown={(e) => {
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

const CloseButton = ({ onClick }) => (
  <button type="button" className="modal-close" aria-label="Close" onClick={onClick}><Icon name="close" /></button>
);

/** A floating box beside the element that opened it. */
function Popover({ anchor, onClose, children, className }) {
  const ref = useRef();
  const [at, setAt] = useState({ visibility: "hidden" });
  useDismiss(ref, true, onClose);
  useLayoutEffect(() => {
    const a = anchor.getBoundingClientRect();
    const p = ref.current.getBoundingClientRect();
    const panel = anchor.closest(".panel")?.getBoundingClientRect();
    if (board.size.width < 600) setAt({ left: Math.max(8, Math.min(a.left, innerWidth - p.width - 8)), top: Math.max(8, a.top - p.height - 10) });
    else setAt({ left: Math.min((panel || a).right + 8, innerWidth - p.width - 8), top: Math.max(8, Math.min(a.top, innerHeight - p.height - 8)) });
  }, [anchor]);
  return <div ref={ref} className={cx("popover island", className)} style={at}>{children}</div>;
}

// ---------------------------------------------------------------- colours

const STROKES = ["#1e1e1e", "#e03131", "#2f9e44", "#1971c2", "#f08c00"];
const FILLS = ["transparent", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#ffec99"];
const NOTES = ["#ffdf6b", "#fcc2d7", "#b2f2bb", "#a5d8ff", "#ffd8a8"];
const PAPERS = ["#ffffff", "#f8f9fa", "#f5faff", "#fffce8", "#fdf8f6"];
const STROKE_PALETTE = ["#1e1e1e", "#343a40", "#868e96", "#ffffff", "#846358", "#e03131", "#c2255c", "#9c36b5", "#6741d9", "#1971c2", "#0c8599", "#099268", "#2f9e44", "#f08c00", "#e8590c"];
const FILL_PALETTE = ["transparent", "#ffffff", "#e9ecef", "#ced4da", "#eaddd7", "#ffc9c9", "#fcc2d7", "#eebefa", "#d0bfff", "#a5d8ff", "#99e9f2", "#96f2d7", "#b2f2bb", "#ffec99", "#ffd8a8"];

const Swatch = ({ color, className, outline, ...rest }) => (
  <button type="button" className={cx("swatch", color === "transparent" && "clear", (outline || color === "transparent") && "outlined", className)} title={color} aria-label={color} style={{ "--swatch": color }} {...rest} />
);

function ColorPicker({ value, picks, palette, onChange, outline, label, compact, pen }) {
  const [anchor, setAnchor] = useState(null);
  const [hex, setHex] = useState("");
  const pick = (color, final = true) => onChange(color, final);
  return (
    <div className={cx("colors", compact && "compact")}>
      {!compact && (
        <>
          <div className="picks">
            {picks.map((c) => <Swatch key={c} color={c} outline={outline} className={c === value && "active"} aria-pressed={c === value} onClick={() => pick(c)} />)}
          </div>
          <div className="color-divider" />
        </>
      )}
      <button
        type="button"
        className={cx("swatch current", value === "transparent" && "clear", (outline || value === "transparent") && "outlined")}
        style={{ "--swatch": value }}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label={label}
        title={label}
        onClick={(e) => (setHex(value.replace("#", "")), setAnchor(anchor ? null : e.currentTarget))}
      >
        {pen && <span className="pen-mark"><Icon name="strokePen" /></span>}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} className="color-popover">
          <h4>Colors</h4>
          <div className="palette">
            {palette.map((c) => <Swatch key={c} color={c} outline={c === "#ffffff"} className={cx("large", c === value && "active")} onClick={() => (pick(c), setHex(c.replace("#", "")))} />)}
          </div>
          <h4>Hex code</h4>
          <div className="hex">
            <span>#</span>
            <input
              value={hex}
              spellCheck={false}
              aria-label="Hex code"
              onChange={(e) => {
                setHex(e.target.value);
                if (/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(e.target.value)) pick("#" + e.target.value);
              }}
            />
            <input type="color" aria-label="Pick any color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"} onChange={(e) => (pick(e.target.value), setHex(e.target.value.slice(1)))} />
          </div>
        </Popover>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the options panel

function Choice({ legend, options, value, onChange }) {
  return (
    <fieldset>
      <legend>{t(legend)}</legend>
      <div className="buttons">
        {options.map(([v, icon, title]) => (
          <label key={String(v)} className={cx("option", v === value && "active")} title={title}>
            <input type="radio" name={legend} checked={v === value} onChange={() => onChange(v)} aria-label={title} />
            <Icon name={icon} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const Buttons = ({ legend, options }) => (
  <fieldset>
    <legend>{t(legend)}</legend>
    <div className="buttons">
      {options.map(([title, icon, onClick]) => (
        <button key={title} type="button" className="option" title={t(title)} aria-label={t(title)} onClick={onClick}>
          {typeof icon === "string" ? <Icon name={icon} /> : icon}
        </button>
      ))}
    </div>
  </fieldset>
);

const HEADS = [[null, "headNone", "None"], ["arrow", "headArrow", "Arrow"], ["triangle", "headTriangle", "Triangle"], ["bar", "headBar", "Bar"], ["dot", "headDot", "Dot"]];
const FONT_LIST = [["hand", "freedraw", "Hand-drawn"], ["normal", "fontNormal", "Normal"], ["code", "code", "Code"], ["sans", "text", "Plain"]];

function Arrowheads({ start, end, onChange }) {
  const [open, setOpen] = useState(null);
  const icon = (v) => HEADS.find((h) => h[0] === v)?.[1] || "headArrow";
  return (
    <fieldset>
      <legend>{t("Arrowheads")}</legend>
      <div className="buttons">
        {[["startArrowhead", start, true], ["endArrowhead", end, false]].map(([key, value, flip]) => (
          <button key={key} type="button" className="option" aria-label={flip ? "Start arrowhead" : "End arrowhead"} aria-haspopup="dialog" onClick={(e) => setOpen(open?.key === key ? null : { key, flip, value, anchor: e.currentTarget })}>
            <Icon name={icon(value)} flip={flip && value !== null} />
          </button>
        ))}
      </div>
      {open && (
        <Popover anchor={open.anchor} onClose={() => setOpen(null)}>
          <div className="buttons">
            {HEADS.map(([v, name, title]) => (
              <button key={title} type="button" className={cx("option", (open.key === "startArrowhead" ? start : end) === v && "active")} title={title} aria-label={title} onClick={() => (onChange({ [open.key]: v }), setOpen(null))}>
                <Icon name={name} flip={open.flip && v !== null} />
              </button>
            ))}
          </div>
        </Popover>
      )}
    </fieldset>
  );
}

function FontFamily({ value, onChange }) {
  const [anchor, setAnchor] = useState(null);
  return (
    <fieldset>
      <legend>{t("Font family")}</legend>
      <div className="buttons fonts">
        {FONT_LIST.slice(0, 3).map(([v, icon, title]) => (
          <button key={v} type="button" className={cx("option", v === value && "active")} aria-pressed={v === value} title={title} aria-label={title} onClick={() => onChange(v)}><Icon name={icon} /></button>
        ))}
        <span className="color-divider" />
        <button type="button" className={cx("option", value === "sans" && "active")} title="Show font picker" aria-label="Show font picker" aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}><Icon name="text" /></button>
      </div>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} className="font-popover">
          {FONT_LIST.map(([v, icon, title]) => (
            <button key={v} type="button" className={cx("item", v === value && "active")} style={{ fontFamily: S.FONTS[v] }} onClick={() => (onChange(v), setAnchor(null))}>
              <span className="item-icon"><Icon name={icon} /></span>{title}
            </button>
          ))}
        </Popover>
      )}
    </fieldset>
  );
}

const panelTypes = (b) => {
  if (b.sel.size && b.tool === "selection") return new Set(b.selected.map((el) => el.type));
  if (b.tool === "autoshape") return new Set(["rectangle"]);
  return new Set(["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text", "note", "bucket"].filter((k) => k === b.tool));
};

function Panel({ hideColors }) {
  const b = useBoard();
  const types = panelTypes(b);
  if (!types.size) return null;
  const els = b.tool === "selection" ? b.selected : [];
  const has = (...names) => names.some((n) => types.has(n));
  const get = (key) => {
    const el = els.find((o) => o[key] !== undefined);
    return el ? el[key] : b.style[key];
  };
  const set = (key) => (value, final) => b.setStyle({ [key]: value }, final);
  const noteOnly = types.size === 1 && has("note");
  const background = noteOnly ? (els[0]?.backgroundColor ?? b.style.noteColor) : get("backgroundColor");
  const labelled = els.some((el) => el.label && el.type !== "frame") || has("text");
  const strokes = has("rectangle", "diamond", "ellipse", "arrow", "line");
  return (
    <div className="panel-content">
      {!hideColors && has("rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text", "note") && (
        <div>
          <h3>{t(noteOnly ? "Text color" : "Stroke")}</h3>
          <ColorPicker value={get("strokeColor")} picks={STROKES} palette={STROKE_PALETTE} onChange={set("strokeColor")} label={t("Stroke")} />
        </div>
      )}
      {!hideColors && has("rectangle", "diamond", "ellipse", "line", "freedraw", "note", "bucket") && (
        <div>
          <h3>{t("Background")}</h3>
          <ColorPicker value={background} picks={noteOnly ? NOTES : FILLS} palette={FILL_PALETTE} onChange={set(noteOnly ? "noteColor" : "backgroundColor")} label={t("Background")} />
        </div>
      )}
      {!noteOnly && has("rectangle", "diamond", "ellipse", "line", "freedraw") && background !== "transparent" && (
        <Choice legend="Fill" value={get("fillStyle")} onChange={set("fillStyle")} options={[["hachure", "hachure", "Hachure"], ["cross-hatch", "cross", "Cross-hatch"], ["solid", "solid", "Solid"]]} />
      )}
      {(strokes || has("freedraw")) && <Choice legend="Stroke width" value={get("strokeWidth")} onChange={set("strokeWidth")} options={[[1, "thin", "Thin"], [2, "medium", "Medium"], [4, "bold", "Bold"]]} />}
      {has("freedraw") && <Choice legend="Pressure" value={get("pressure")} onChange={set("pressure")} options={[["constant", "constant", "Constant"], ["variable", "variable", "Variable"]]} />}
      {strokes && <Choice legend="Stroke style" value={get("strokeStyle")} onChange={set("strokeStyle")} options={[["solid", "thin", "Solid"], ["dashed", "dashed", "Dashed"], ["dotted", "dotted", "Dotted"]]} />}
      {(strokes || has("note")) && <Choice legend="Sloppiness" value={get("roughness")} onChange={set("roughness")} options={[[0, "rough0", "Architect"], [1, "rough1", "Artist"], [2, "rough2", "Cartoonist"]]} />}
      {has("rectangle", "diamond", "line", "note") && <Choice legend="Edges" value={get("round")} onChange={set("round")} options={[[false, "sharp", "Sharp"], [true, "round", "Round"]]} />}
      {has("arrow") && <Choice legend="Arrow type" value={get("arrowType")} onChange={set("arrowType")} options={[["sharp", "arrowSharp", "Sharp arrow"], ["round", "arrowRound", "Curved arrow"], ["elbow", "arrowElbow", "Elbow arrow"]]} />}
      {has("arrow") && <Arrowheads start={get("startArrowhead")} end={get("endArrowhead")} onChange={(p) => b.setStyle(p)} />}
      {labelled && <FontFamily value={get("fontFamily")} onChange={set("fontFamily")} />}
      {labelled && <Choice legend="Font size" value={get("fontSize")} onChange={set("fontSize")} options={[[16, "sizeS", "Small"], [20, "sizeM", "Medium"], [28, "sizeL", "Large"], [36, "sizeXL", "Very large"]]} />}
      {has("text") && <Choice legend="Text align" value={get("textAlign")} onChange={set("textAlign")} options={[["left", "alignLeft", "Left"], ["center", "alignCenter", "Center"], ["right", "alignRight", "Right"]]} />}
      {!has("bucket") && (
        <label className="opacity">
          {t("Opacity")}
          <span className="range" style={{ "--progress": get("opacity") / 100 }}>
            <input type="range" min="0" max="100" step="10" value={get("opacity")} onChange={(e) => b.setStyle({ opacity: +e.target.value }, false)} onPointerUp={() => b.commit()} onKeyUp={() => b.commit()} />
            <span className="range-value">{get("opacity")}</span>
            {get("opacity") > 0 && <span className="range-zero">0</span>}
          </span>
        </label>
      )}
      {!has("bucket", "freedraw") || els.length ? (
        !has("bucket") && <Buttons legend="Layers" options={[["Send to back", "toBack", () => b.reorder("back")], ["Send backward", "backward", () => b.reorder("backward")], ["Bring forward", "forward", () => b.reorder("forward")], ["Bring to front", "toFront", () => b.reorder("front")]]} />
      ) : null}
      {els.length > 1 && <Buttons legend="Align" options={[["Align left", "alignLeft", () => b.align("left")], ["Align right", "alignRight", () => b.align("right")], ["Align top", "toFront", () => b.align("top")], ["Align bottom", "toBack", () => b.align("bottom")]]} />}
      {els.length > 0 && (
        <Buttons
          legend="Actions"
          options={[
            ["Duplicate", "duplicate", () => b.duplicate()],
            ["Delete", "trash", () => b.remove()],
            ["Flip horizontal", "flipH", () => b.flip("h")],
            ["Flip vertical", "flipV", () => b.flip("v")],
            ...(els.length > 1 ? [[els.every((el) => el.groupId && el.groupId === els[0].groupId) ? "Ungroup" : "Group", "group", () => (els.every((el) => el.groupId && el.groupId === els[0].groupId) ? b.ungroup() : b.group())]] : []),
          ]}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- menus

function PreferencesMenu() {
  const b = useBoard();
  const { prefs } = b;
  const row = (label, name, options, value, onChange) => (
    <div className="item bare">
      <span className="item-icon" />
      <span className="item-text">{label}</span>
      <Radios name={name} label={label} options={options} value={value} onChange={onChange} />
    </div>
  );
  return (
    <div className="menu island submenu" role="menu">
      {row("Select on", "box", [[false, "Wrap"], [true, "Overlap"]], prefs.overlap, (overlap) => b.setPref({ overlap }))}
      {row("Input", "input", [[false, "Trackpad"], [true, "Mouse"]], prefs.mouse, (mouse) => b.setPref({ mouse }))}
      <Item checked={b.toolLock} keys="Q" onClick={() => b.set({ toolLock: !b.toolLock })}>Tool lock</Item>
      <Item checked={prefs.snap} keys={`${ALT}+S`} onClick={() => b.setPref({ snap: !prefs.snap })}>Snap to objects</Item>
      <Item checked={prefs.grid} keys={`${MOD}+'`} onClick={() => b.setPref({ grid: !prefs.grid })}>Toggle grid</Item>
      <Item checked={b.zen} keys={`${ALT}+Z`} onClick={() => b.set({ zen: !b.zen })}>Zen mode</Item>
      <Item checked={b.viewMode} keys={`${ALT}+R`} onClick={() => b.set({ viewMode: !b.viewMode, sel: new Set() })}>View mode</Item>
      <Item checked={prefs.minimap} onClick={() => b.setPref({ minimap: !prefs.minimap })}>Minimap</Item>
      <Item checked={prefs.stats} keys={`${ALT}+/`} onClick={() => b.setPref({ stats: !prefs.stats })}>Canvas & Shape properties</Item>
      <Item checked={prefs.binding} onClick={() => b.setPref({ binding: !prefs.binding })}>Arrow binding</Item>
      <Item checked={prefs.hints} onClick={() => b.setPref({ hints: !prefs.hints })}>Toolbar hints</Item>
    </div>
  );
}

function MainMenu({ mobile }) {
  const b = useBoard();
  const [prefsOpen, setPrefsOpen] = useState(false);
  const k = (keys) => (mobile ? undefined : keys);
  return (
    <Menu className="main-menu" triggerClass="main-trigger" labelId="menu-label" button={<Icon name="menu" />}>
      {(close) => {
        const run = (fn) => () => (close(), fn());
        const note = run(() => b.notify(PLACEHOLDER));
        return (
          <>
            <Item icon="open" keys={k(`${MOD}+O`)} onClick={run(() => act("open"))}>{t("Open")}</Item>
            <Item icon="save" onClick={run(() => act("save"))}>{t("Save to...")}</Item>
            <Item icon="exportImage" keys={k(`${MOD}+Shift+E`)} onClick={run(() => act("export"))}>{t("Export image...")}</Item>
            <Item icon="users" onClick={run(() => act("share"))}>{t("Live collaboration...")}</Item>
            <Item icon="bolt" highlight keys={k(`${MOD}+/`)} onClick={run(() => act("palette"))}>{t("Command palette")}</Item>
            <Item icon="search" keys={k(`${MOD}+F`)} onClick={run(() => act("search"))}>{t("Find on canvas")}</Item>
            <Item icon="help" keys={k("?")} onClick={run(() => act("help"))}>{t("Help")}</Item>
            <Item icon="trash" onClick={run(() => act("reset"))}>{t("Reset the canvas")}</Item>
            <hr />
            <Item icon="code" onClick={note}>{t("Source code")}</Item>
            <Item icon="heart" onClick={note}>{t("Follow us")}</Item>
            <Item icon="chat" onClick={note}>{t("Community chat")}</Item>
            <hr />
            <div className="submenu-wrap" onPointerEnter={(e) => e.pointerType === "mouse" && setPrefsOpen(true)} onPointerLeave={(e) => e.pointerType === "mouse" && setPrefsOpen(false)}>
              <button type="button" role="menuitem" className={cx("item", prefsOpen && "hover")} aria-haspopup="menu" aria-expanded={prefsOpen} onClick={() => setPrefsOpen(true)}>
                <span className="item-icon"><Icon name="sliders" /></span>
                <span className="item-text">{t("Preferences")}</span>
                <span className="item-icon chevron"><Icon name="chevron" /></span>
              </button>
              {prefsOpen && <PreferencesMenu />}
            </div>
            <div className="item bare">
              <span className="item-text">{t("Theme")}</span>
              <Radios name="theme" label={t("Theme")} value={b.prefs.theme} onChange={(theme) => b.setPref({ theme })} options={[["light", <Icon name="sun" />, "Light mode"], ["dark", <Icon name="moon" />, "Dark mode"], ["system", <Icon name="monitor" />, "System mode"]]} />
            </div>
            <select className="language" aria-label="Language" value={b.prefs.lang} onChange={(e) => b.setPref({ lang: e.target.value })}>
              {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
            <div className="paper-row">
              <div>{t("Canvas background")}</div>
              <ColorPicker compact={mobile} outline value={b.background} picks={PAPERS} palette={["#ffffff", ...FILL_PALETTE.slice(2)]} label={t("Canvas background")} onChange={(background) => (b.set({ background }), b.persist())} />
            </div>
          </>
        );
      }}
    </Menu>
  );
}

function MoreMenu({ mobile, hidden = [] }) {
  const b = useBoard();
  const active = ["frame", "embed", "autoshape", "laser", "bucket", "lasso", ...hidden].includes(b.tool) && !(mobile && b.tool === "lasso");
  const k = (keys) => (mobile ? undefined : keys);
  return (
    <Menu className="more-menu" triggerClass={cx("more-trigger", active && "active")} label={t("More tools")} title={t("More tools")} button={<Icon name="dots" />}>
      {(close) => {
        const tool = (id) => () => (close(), b.setTool(id));
        const run = (fn) => () => (close(), fn());
        return (
          <>
            {hidden.map((id) => <Item key={id} icon={id} onClick={tool(id)}>{t(TOOL_NAMES[id])}</Item>)}
            <Item icon="image" keys={k("9")} onClick={run(insertPicture)}>{t("Insert image")}</Item>
            {mobile && <Item icon="note" onClick={tool("note")}>{t("Sticky note")}</Item>}
            <Item icon="frame" keys={k("F")} onClick={tool("frame")}>{t("Frame tool")}</Item>
            <Item icon="embed" onClick={tool("embed")}>{t("Web Embed")}</Item>
            <Item icon="autoshape" keys={k("Shift+X")} onClick={tool("autoshape")}>{t("Draw to shape")}</Item>
            <Item icon="laser" keys={k("K")} onClick={tool("laser")}>{t("Laser pointer")}</Item>
            <Item icon="bucket" keys={k("B")} onClick={tool("bucket")}>{t("Bucket fill")}</Item>
            {!mobile && <Item icon="lasso" onClick={tool("lasso")}>{t("Lasso selection")}</Item>}
            <div className="menu-heading">{t("Generate")}</div>
            <Item icon="brain" badge="AI" onClick={run(() => b.notify(NEEDS_SERVER))}>{t("Text to diagram")}</Item>
            <Item icon="flowchart" onClick={run(() => act("mermaid"))}>{t("Mermaid to drawing")}</Item>
            <Item icon="wand" badge="AI" onClick={run(() => b.notify(NEEDS_SERVER))}>{t("Wireframe to code")}</Item>
          </>
        );
      }}
    </Menu>
  );
}

function ZoomMenu() {
  const b = useBoard();
  const percent = `${Math.round(b.view.zoom * 100)}%`;
  return (
    <Menu className="zoom-menu" triggerClass="zoom-trigger" label={`Zoom: ${percent}`} button={percent}>
      {(close) => {
        const run = (fn) => () => (close(), fn());
        return (
          <>
            <Item icon="plus" keys={`${MOD}++`} onClick={b.zoomIn}>{t("Zoom in")}</Item>
            <Item icon="minus" keys={`${MOD}+-`} onClick={b.zoomOut}>{t("Zoom out")}</Item>
            <hr />
            <Item icon="zoomFit" keys="Shift+1" onClick={run(() => b.zoomToFit())}>{t("Zoom to fit")}</Item>
            <Item icon="zoomFit" keys="Shift+2" onClick={run(() => b.sel.size && b.zoomToFit(b.selected, 5))}>{t("Zoom to selection")}</Item>
            <Item icon="zoomReset" keys="Shift+0" onClick={run(b.resetZoom)}>{t("Reset zoom")}</Item>
          </>
        );
      }}
    </Menu>
  );
}

function ContextMenu({ at, onClose }) {
  const b = useBoard();
  const ref = useRef();
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useDismiss(ref, true, onClose);
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.max(4, Math.min(at.x, innerWidth - r.width - 4)), top: Math.max(4, Math.min(at.y, innerHeight - r.height - 4)) });
    ref.current.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);
  const run = (fn) => () => (onClose(), fn());
  const els = b.selected;
  return (
    <div ref={ref} className="menu island context-menu" role="menu" style={pos} onKeyDown={menuKeys} onContextMenu={(e) => e.preventDefault()}>
      {els.length ? (
        <>
          <Item keys={`${MOD}+X`} onClick={run(async () => (await b.copy(), b.remove()))}>{t("Cut")}</Item>
          <Item keys={`${MOD}+C`} onClick={run(() => b.copy())}>{t("Copy")}</Item>
          <Item keys={`${MOD}+V`} onClick={run(() => b.paste())}>{t("Paste")}</Item>
          <hr />
          <Item keys={`Shift+${ALT}+C`} onClick={run(() => b.copyPng())}>Copy to clipboard as PNG</Item>
          <Item keys={`${MOD}+${ALT}+C`} onClick={run(() => b.copyStyles())}>Copy styles</Item>
          <Item keys={`${MOD}+${ALT}+V`} onClick={run(() => b.pasteStyles())}>Paste styles</Item>
          <Item onClick={run(() => b.addToLibrary())}>Add to library</Item>
          <hr />
          {els.length > 1 && <Item keys={`${MOD}+G`} onClick={run(() => b.group())}>Group selection</Item>}
          {els.some((el) => el.groupId) && <Item keys={`${MOD}+Shift+G`} onClick={run(() => b.ungroup())}>Ungroup selection</Item>}
          <Item keys={`${MOD}+${ALT}+[`} onClick={run(() => b.reorder("back"))}>Send to back</Item>
          <Item keys={`${MOD}+${ALT}+]`} onClick={run(() => b.reorder("front"))}>Bring to front</Item>
          <Item keys="Shift+H" onClick={run(() => b.flip("h"))}>Flip horizontal</Item>
          <Item keys="Shift+V" onClick={run(() => b.flip("v"))}>Flip vertical</Item>
          <Item keys={`${MOD}+Shift+L`} onClick={run(() => b.toggleLock())}>{els.every((el) => el.locked) ? "Unlock" : "Lock"}</Item>
          <Item keys={`${MOD}+D`} onClick={run(() => b.duplicate())}>{t("Duplicate")}</Item>
          <hr />
          <Item danger keys="Delete" onClick={run(() => b.remove())}>{t("Delete")}</Item>
        </>
      ) : (
        <>
          <Item keys={`${MOD}+V`} onClick={run(() => b.paste())}>{t("Paste")}</Item>
          <Item keys={`Shift+${ALT}+C`} onClick={run(() => b.copyPng())}>Copy to clipboard as PNG</Item>
          <Item keys={`${MOD}+A`} onClick={run(() => b.set({ tool: "selection", sel: new Set(b.els.filter((el) => !el.locked).map((el) => el.id)) }))}>Select all</Item>
          <hr />
          <Item keys={`${MOD}+'`} onClick={run(() => b.setPref({ grid: !b.prefs.grid }))}>Toggle grid</Item>
          <Item keys={`${ALT}+S`} onClick={run(() => b.setPref({ snap: !b.prefs.snap }))}>Snap to objects</Item>
          <Item keys={`${ALT}+Z`} onClick={run(() => b.set({ zen: !b.zen }))}>Zen mode</Item>
          <Item keys={`${ALT}+R`} onClick={run(() => b.set({ viewMode: !b.viewMode }))}>View mode</Item>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- toolbar

function ToolButton({ id, name, icon = id, keys = [], showKey, checked, onClick, children }) {
  const b = useBoard();
  const active = checked ?? b.tool === id;
  const label = t(name);
  return (
    <button type="button" className={cx("tool", active && "active", active && FILLABLE.includes(id) && "filled")} title={keys.length ? `${label} — ${keys.join(" or ")}` : label} aria-label={label} aria-keyshortcuts={keys.join(" ") || undefined} aria-pressed={active} onClick={onClick || (() => b.setTool(id))}>
      <Icon name={icon} />
      {showKey && keys[0] && <span className="key">{keys[0]}</span>}
      {children}
    </button>
  );
}

function Hint() {
  const b = useBoard();
  if (!b.prefs.hints || b.viewMode) return null;
  let hint = null;
  if (b.lineId) hint = <>Click to add another point. Press <kbd>Escape</kbd> or <kbd>Enter</kbd> when you're done</>;
  else if (b.editing) hint = <>Press <kbd>Escape</kbd> or <kbd>{MOD}</kbd><kbd>Enter</kbd> to finish editing</>;
  else if (b.tool === "selection" && !b.sel.size) hint = <>To move canvas, hold <kbd>Scroll wheel</kbd> or <kbd>Space</kbd> while dragging, or use the hand tool</>;
  else if (b.tool === "selection" && b.sel.size === 1 && S.canHoldLabel(b.selected[0])) hint = <>Double-click or press <kbd>Enter</kbd> to add text</>;
  else if (b.tool === "arrow") hint = <>Click to start multiple points, drag for single line. Press <kbd>A</kbd> again to change arrow type.</>;
  else if (b.tool === "line") hint = "Click to start multiple points, drag for single line";
  else if (b.tool === "freedraw") hint = "Click and drag, release when you're finished";
  else if (b.tool === "text") hint = "Tip: you can also add text by double-clicking anywhere with the selection tool";
  else if (b.tool === "note") hint = "Click to place a note, or drag to size it";
  return hint && <div className="hint"><span>{hint}</span></div>;
}

const DecorArrow = ({ size: [w, h], line, head }) => (
  <svg viewBox={`0 0 ${w} ${h}`} style={{ width: w, height: h }} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={line} />
    <path d={head} fill="currentColor" />
  </svg>
);

function Toolbar({ compact, welcome }) {
  const b = useBoard();
  // On narrow screens the least used tools move into the "More tools" menu.
  const room = b.size.width - 180;
  const missing = compact ? Math.min(4, Math.max(0, Math.ceil((514 - room) / 38))) : 0;
  const hidden = ["note", "line", "diamond", "ellipse"].slice(0, missing);
  return (
    <section aria-labelledby="shapes-title">
      <div className={cx("toolbar island", compact && "compact")}>
        <h2 className="visually-hidden" id="shapes-title">Shapes</h2>
        <ToolButton id="lock" name="Keep selected tool active after drawing" keys={["Q"]} icon={b.toolLock ? "lock" : "lockOpen"} checked={b.toolLock} onClick={() => b.set({ toolLock: !b.toolLock })} />
        <div className="divider after" />
        <ToolButton id="hand" name="Hand (panning tool)" keys={["H"]} />
        {TOOLS.filter(([id]) => !hidden.includes(id)).map(([id, name, ...keys]) => <ToolButton key={id} id={id} name={name} keys={keys} showKey={!compact} />)}
        <div className="divider before" />
        <MoreMenu hidden={hidden} />
        <Hint />
        {welcome && (
          <div className="decor decor-tools">
            <div>{t("Pick a tool & Start drawing!")}</div>
            <DecorArrow size={[38, 78]} line="M1 77c14-2 31.800-12 35-24 3.200-12-6-35-9.500-43.500" head="m24.200 1.100-2.200 16.300 13.300-4.200z" />
          </div>
        )}
      </div>
    </section>
  );
}

function UndoRedo() {
  const b = useBoard();
  return (
    <div className="undo-redo">
      <button type="button" aria-label={t("Undo")} title={`${t("Undo")} — ${MOD}+Z`} disabled={!b.undoStack.length} onClick={() => b.undo()}><Icon name="undo" /></button>
      <button type="button" aria-label={t("Redo")} title={`${t("Redo")} — ${MOD}+Shift+Z`} disabled={!b.redoStack.length} onClick={() => b.redo()}><Icon name="redo" /></button>
    </div>
  );
}

const LibraryButton = () => {
  const b = useBoard();
  return <button type="button" className="square" title={t("Library")} aria-label={t("Library")} aria-pressed={!!b.sidebar} onClick={() => b.set({ sidebar: b.sidebar ? null : "library" })}><Icon name="sidebar" /></button>;
};

// ---------------------------------------------------------------- welcome screen

function Welcome({ mobile }) {
  const row = (icon, label, keys, onClick) => (
    <button type="button" className="welcome-item" onClick={onClick}>
      <Icon name={icon} />
      <span>{t(label)}</span>
      {!mobile && keys && <span className="welcome-keys">{keys}</span>}
    </button>
  );
  return (
    <div className="welcome">
      <div className="logo decor-font">
        <LogoMark />
        <svg className="logo-text" viewBox="0 0 229 28" role="img" aria-label="Sketchboard">
          <text x="0" y="23.500" textLength="229" lengthAdjust="spacingAndGlyphs">SKETCHBOARD</text>
        </svg>
      </div>
      <div className="welcome-heading decor-font">
        {t("Your drawings are saved in your browser's storage.")}<br />
        {t("Browser storage can be cleared unexpectedly.")}<br />
        {t("Save your work to a file regularly to avoid losing it.")}
      </div>
      <div className="welcome-menu">
        {row("open", "Open", `${MOD}+O`, () => act("open"))}
        {row("help", "Help", "?", () => act("help"))}
        {row("users", "Live collaboration...", null, () => act("share"))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- sidebar

function Thumbnail({ items, onClick, onRemove }) {
  const ref = useRef();
  useEffect(() => {
    let live = true;
    toCanvas(items, { scale: 2 }).then((canvas) => {
      if (live) ref.current?.replaceChildren(canvas);
    });
    return () => (live = false);
  }, [items]);
  return (
    <div className="thumb">
      <button type="button" aria-label="Insert this item" onClick={onClick}><span ref={ref} /></button>
      <button type="button" className="thumb-remove" aria-label="Remove from library" onClick={onRemove}><Icon name="close" /></button>
    </div>
  );
}

function Search() {
  const b = useBoard();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = q ? b.els.filter((el) => (el.text || el.label || "").toLowerCase().includes(q)) : [];
  useEffect(() => () => b.set({ found: null }), [b]);
  const go = (el) => {
    const [x, y] = S.center(el);
    const { zoom } = b.view;
    b.set({ found: el.id, view: { zoom, x: b.size.width / 2 / zoom - x, y: b.size.height / 2 / zoom - y } });
  };
  return (
    <div className="search">
      <input autoFocus type="search" placeholder="Find text on canvas..." aria-label="Find text on canvas" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && found[0] && go(found[(found.findIndex((el) => el.id === b.found) + 1) % found.length])} />
      {q && <p>{found.length ? `${found.length} ${found.length === 1 ? "result" : "results"}` : "No matches found..."}</p>}
      {found.map((el) => <button key={el.id} type="button" className={cx("result", b.found === el.id && "active")} onClick={() => go(el)}>{(el.text || el.label).slice(0, 80)}</button>)}
    </div>
  );
}

function Sidebar({ mobile }) {
  const b = useBoard();
  if (!b.sidebar) return null;
  const tabs = [["search", "search", "Find on canvas"], ["library", "book", "Library"], ["comments", "chat", "Comments"], ["presentation", "present", "Presentation"]];
  return (
    <aside className={cx("sidebar", b.docked && "docked")} aria-label="Sidebar">
      <div className="sidebar-header">
        <div className="tabs" role="tablist">
          {tabs.map(([id, icon, name], i) => (
            <button key={id} type="button" role="tab" aria-selected={b.sidebar === id} aria-label={t(name)} title={t(name)} className={cx(b.sidebar === id && "active", i > 1 && b.sidebar !== id && "faded")} onClick={() => b.set({ sidebar: id })}><Icon name={icon} /></button>
          ))}
        </div>
        {!mobile && <button type="button" className={cx("sidebar-button", b.docked && "pinned")} aria-label="Keep the sidebar open" title="Keep the sidebar open" aria-pressed={!!b.docked} onClick={() => b.set({ docked: !b.docked })}><Icon name="pin" /></button>}
        <button type="button" className="sidebar-button" aria-label="Close" onClick={() => b.set({ sidebar: null })}><Icon name="close" /></button>
      </div>
      {b.sidebar === "search" && <Search />}
      {b.sidebar === "library" && (
        <div className="library">
          <div className="library-top">
            <Menu className="library-menu" triggerClass="library-trigger" label="Library options" button={<Icon name="dots" />}>
              {(close) => (
                <>
                  <Item icon="plus" onClick={() => (close(), b.sel.size ? b.addToLibrary() : b.notify("Select something on the canvas first."))}>Add selection</Item>
                  <Item icon="trash" onClick={() => (close(), b.set({ library: [] }), b.store("library", []))}>Reset library</Item>
                </>
              )}
            </Menu>
          </div>
          {b.library.length ? (
            <div className="thumbs">
              {b.library.map((items, i) => <Thumbnail key={items[0].id} items={items} onClick={() => b.insertAt(items)} onRemove={() => b.removeFromLibrary(i)} />)}
            </div>
          ) : (
            <div className="library-empty">
              <strong>No items added yet...</strong>
              <p>Select an item on canvas to add it here, or install a library from the public repository, below.</p>
            </div>
          )}
          {b.sel.size > 0 && <button type="button" className="wide-button" onClick={() => b.addToLibrary()}>Add to library</button>}
          <button type="button" className={cx("wide-button browse", b.library.length > 0 && "low")} onClick={() => b.notify(NEEDS_SERVER)}>Browse libraries</button>
        </div>
      )}
      {["comments", "presentation"].includes(b.sidebar) && (
        <div className="library"><div className="library-empty"><strong>{b.sidebar === "comments" ? "Comments" : "Presentations"}</strong><p>{NEEDS_SERVER}</p></div></div>
      )}
    </aside>
  );
}

// ---------------------------------------------------------------- dialogs

// "/" separates alternatives, spaces separate keys.
const SHORTCUTS = {
  Tools: `Hand (panning tool)|H
Selection|V / 1
Rectangle|R / 2
Diamond|D / 3
Ellipse|O / 4
Arrow|A / 5
Line|L / 6
Draw|P / 7
Text|T / 8
Sticky note|N
Insert image|9
Eraser|E / 0
Frame tool|F
Laser pointer|K
Bucket fill|B
Draw to shape|Shift X
Edit text / add label|Enter
Add new line (text editor)|Enter
Finish editing (text editor)|Esc / Cmd Enter
Curved arrow|A click click click
Curved line|L click click click
Keep selected tool active after drawing|Q`,
  View: `Zoom in|Cmd +
Zoom out|Cmd -
Reset zoom|Cmd 0
Zoom to fit all elements|Shift 1
Zoom to selection|Shift 2
Move page up/down|PgUp/PgDn
Move page left/right|Shift PgUp/PgDn
Zen mode|Option Z
Snap to objects|Option S
Toggle grid|Cmd '
View mode|Option R
Toggle light/dark theme|Option Shift D
Canvas & Shape properties|Option ⁄
Find on canvas|Cmd F
Command palette|Cmd ⁄ / Cmd Shift P`,
  Editor: `Create a flowchart from a generic element|Cmd Arrow_Key
Move canvas|Space drag / Wheel drag
Reset the canvas|Cmd Delete
Delete|Delete
Cut|Cmd X
Copy|Cmd C
Paste|Cmd V
Select all|Cmd A
Add element to selection|Shift click
Copy to clipboard as PNG|Shift Option C
Copy styles|Cmd Option C
Paste styles|Cmd Option V
Send to back|Cmd Option [
Bring to front|Cmd Option ]
Send backward|Cmd [
Bring forward|Cmd ]
Align top|Cmd Shift Up
Align bottom|Cmd Shift Down
Align left|Cmd Shift Left
Align right|Cmd Shift Right
Duplicate|Cmd D / Option drag
Lock/unlock selection|Cmd Shift L
Undo|Cmd Z
Redo|Cmd Shift Z
Group selection|Cmd G
Ungroup selection|Cmd Shift G
Flip horizontal|Shift H
Flip vertical|Shift V`,
};

function Keys({ keys }) {
  return keys.split(" / ").map((alternative, i) => (
    <span key={i} className="key-group">
      {i > 0 && "or"}
      {alternative.split(" ").map((key, j) => <kbd key={j}>{key.replace("Cmd", MOD).replace("Option", ALT).replace("_", " ").replace("⁄", "/")}</kbd>)}
    </span>
  ));
}

function Help({ onClose }) {
  const link = (icon, label) => <button type="button" className="help-link" onClick={() => (onClose(), board.notify(PLACEHOLDER))}><Icon name={icon} />{label}</button>;
  return (
    <Modal width="960px" title={t("Help")} className="padded help" onClose={onClose}>
      <h2 className="modal-title">{t("Help")}</h2>
      <CloseButton onClick={onClose} />
      <div className="help-links">{link("external", "Documentation")}{link("external", "Read our blog")}{link("code", "Found an issue? Submit")}{link("play", "Videos")}</div>
      <h3>Keyboard shortcuts</h3>
      <div className="help-grid">
        {Object.entries(SHORTCUTS).map(([name, rows]) => (
          <div key={name} className={`help-${name.toLowerCase()}`}>
            <h4>{name}</h4>
            <div className="help-table">
              {rows.split("\n").map((row) => {
                const [label, keys] = row.split("|");
                return <div key={label} className="help-row"><span>{label}</span><span className="help-keys"><Keys keys={keys} /></span></div>;
              })}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** The first letters of someone's name in their colour. */
const Avatar = ({ name, color }) => <span className="avatar" style={{ background: color }} title={name}>{[...name].slice(0, 1).join("").toUpperCase()}</span>;

function People() {
  const b = useBoard();
  if (!b.room) return null;
  const others = [...b.room.people.values()];
  return (
    <button type="button" className="people" aria-label={`${others.length + 1} in this room`} title="People in this room" onClick={() => act("share")}>
      {others.slice(0, 4).map((p, i) => <Avatar key={i} {...p} />)}
      {others.length > 4 && <span className="avatar more">+{others.length - 4}</span>}
      <span className="avatar me">{t("You")}</span>
    </button>
  );
}

function Session({ onClose }) {
  const b = useBoard();
  const [copied, setCopied] = useState(false);
  const { link, people } = b.room;
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true), () => b.notify("Your browser didn't allow copying. Select the link and copy it yourself."));
  const rename = (e) => {
    b.setPref({ name: e.target.value.slice(0, 30) });
    b.room.moved();
  };
  return (
    <Modal width="550px" title={t("Share")} className="padded share" onClose={onClose}>
      <h2>Live collaboration</h2>
      <label className="share-field">Your name<input className="field" value={b.prefs.name} maxLength={30} onChange={rename} /></label>
      <div className="share-field">
        <label htmlFor="room-link">Link</label>
        <div className="share-link">
          <input id="room-link" className="field" readOnly value={link} onFocus={(e) => e.target.select()} />
          <button type="button" className="big-button" onClick={copy}><Icon name="copy" />{copied ? "Copied" : "Copy link"}</button>
        </div>
      </div>
      <div className="share-people" role="status">
        {people.size ? [...people.values()].map((p, i) => <span key={i}><Avatar {...p} />{p.name}</span>) : "Nobody else is here yet. Send the link to invite people."}
      </div>
      <div className="share-text">Anyone with the link can see and change this drawing. It's encrypted before it leaves your device, so the database can't read it.</div>
      <div className="share-or" />
      <div className="share-text">{b.guest ? "When you leave, you get your own drawing back. The others can carry on." : "When you leave, you keep this drawing. The others can carry on in the room."}</div>
      <button type="button" className="big-button leave" onClick={() => (onClose(), b.leaveRoom())}><Icon name="close" />Leave the room</button>
    </Modal>
  );
}

function Share({ onClose }) {
  const b = useBoard();
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const makeLink = async () => {
    if (!board.els.length) return setMessage("Draw something first, then export it to a link.");
    try {
      const url = await toLink(board.els, board.background);
      setLink(url);
      setMessage("Anyone who opens this link gets their own copy of the drawing.");
      await navigator.clipboard.writeText(url).then(() => setMessage("Link copied. Anyone who opens it gets their own copy of the drawing."), () => {});
    } catch {
      setMessage("This drawing is too big for a link. Use Save to... and send the file instead.");
    }
  };
  const startRoom = async () => {
    if (!roomsReady) return setMessage("Live rooms aren't switched on yet: they need the address of an online database.");
    setMessage("");
    await b.enterRoom().catch((error) => setMessage(roomError(error)));
  };
  if (b.room) return <Session onClose={onClose} />;
  return (
    <Modal width="550px" title={t("Share")} className="padded share" onClose={onClose}>
      <h2>Live collaboration</h2>
      <div className="share-text"><p>Invite people to collaborate on your drawing.</p>Everything is encrypted before it leaves your device, so only people with the link can see it.</div>
      <button type="button" className="big-button" disabled={b.joining} onClick={startRoom}><Icon name="play" />{b.joining ? "Connecting..." : "Start session"}</button>
      <div className="share-or"><span>Or</span></div>
      <h2>Shareable link</h2>
      <div className="share-text">Export as a read-only link.</div>
      <button type="button" className="big-button" onClick={makeLink}><Icon name="link" />Export to Link</button>
      {link && <input className="field" readOnly value={link} aria-label="Shareable link" onFocus={(e) => e.target.select()} />}
      {message && <div className="share-text" role="status">{message}</div>}
    </Modal>
  );
}

function Export({ onClose }) {
  const b = board;
  const [kind, setKind] = useState("png");
  const [scale, setScale] = useState(1);
  const [background, setBackground] = useState(true);
  const [dark, setDark] = useState(b.dark);
  const [embed, setEmbed] = useState(false);
  const [note, setNote] = useState("");
  const preview = useRef();
  const els = b.sel.size ? b.selected : b.els;
  const options = { scale: scale * (devicePixelRatio || 1), background: background ? b.background : null, dark, embed, color: b.background };
  useEffect(() => {
    let live = true;
    toCanvas(els, options).then((canvas) => live && preview.current?.replaceChildren(canvas));
    return () => (live = false);
  }, [scale, background, dark]);
  const save = async () => {
    try {
      download(await (kind === "png" ? toPng(els, options) : toSvg(els, options)), fileName(kind));
    } catch {
      setNote("Couldn't make the picture. Try a smaller scale.");
    }
  };
  const copy = async () => {
    try {
      if (kind === "svg") await navigator.clipboard.writeText(await (await toSvg(els, options)).text());
      else await navigator.clipboard.write([new ClipboardItem({ "image/png": toPng(els, options) })]);
      setNote("Copied");
    } catch {
      setNote("Your browser didn't allow copying. Download it instead.");
    }
  };
  const toggle = (label, value, set, small) => (
    <label className="switch-row">
      <span>{label}{small && <small>{small}</small>}</span>
      <input type="checkbox" role="switch" className="switch" checked={value} onChange={(e) => set(e.target.checked)} />
    </label>
  );
  return (
    <Modal width="1080px" title="Export" className="export" onClose={onClose}>
      <CloseButton onClick={onClose} />
      <h2>Export</h2>
      <div className="export-kinds"><Radios name="kind" label="File type" value={kind} onChange={setKind} options={[["png", <><Icon name="image" />PNG</>], ["svg", <><Icon name="svg" />SVG</>]]} /></div>
      <div className={cx("export-preview", !background && "clear")}><div ref={preview} /></div>
      <div className="export-settings">
        {kind === "png" && (
          <div className="export-scale">
            <div className="export-label">Scale<small>1× matches this screen</small></div>
            <Radios name="scale" label="Scale" value={scale} onChange={setScale} options={[[1, <><Icon name="monitor" />1×</>], [2, "2×"], [3, "3×"]]} />
          </div>
        )}
        <div className="switches">
          {toggle("Background", background, setBackground)}
          {toggle("Dark mode", dark, setDark)}
          {toggle("Include drawing data", embed, setEmbed, "Import the file later to edit the drawing")}
        </div>
        {note && <p role="status">{note}</p>}
      </div>
      <div className="export-buttons">
        <button type="button" className="big-button" onClick={save}><Icon name="download" />Download {kind.toUpperCase()}</button>
        <button type="button" className="big-button quiet" onClick={copy}><Icon name="copy" />{t("Copy")}</button>
      </div>
    </Modal>
  );
}

function Confirm({ title, text, label, onDone, onClose }) {
  return (
    <Modal width="450px" title={title} className="padded" onClose={onClose}>
      <h2 className="modal-title">{title}</h2>
      <p>{text}</p>
      <div className="modal-buttons">
        <button type="button" className="plain-button" onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className="plain-button danger" onClick={() => (onClose(), onDone())}>{label}</button>
      </div>
    </Modal>
  );
}

function EmbedPrompt({ done, onClose }) {
  const [url, setUrl] = useState("");
  const finish = (value) => (onClose(), done(value));
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const valid = url.includes(".") && URL.canParse(full);
  return (
    <Modal width="450px" title={t("Web Embed")} className="padded" onClose={() => finish(null)}>
      <h2 className="modal-title">{t("Web Embed")}</h2>
      <form onSubmit={(e) => (e.preventDefault(), valid && finish(new URL(full).href))}>
        <input className="field" autoFocus placeholder="https://" aria-label="Web address" value={url} onChange={(e) => setUrl(e.target.value.trim())} />
        <p className="muted">Some sites don't allow being shown inside another page.</p>
        <div className="modal-buttons">
          <button type="button" className="plain-button" onClick={() => finish(null)}>{t("Cancel")}</button>
          <button type="submit" className="plain-button primary" disabled={!valid}>Insert</button>
        </div>
      </form>
    </Modal>
  );
}

function Mermaid({ onClose }) {
  const [source, setSource] = useState("flowchart TD\n  A[Idea] --> B{Good?}\n  B -->|Yes| C[Build it]\n  B -->|No| A");
  const [error, setError] = useState("");
  const insert = () => {
    try {
      const { noteColor, startArrowhead, endArrowhead, arrowType, pressure, ...style } = board.style;
      const els = flowchartToElements(source, { ...style, angle: 0, locked: false, groupId: null });
      board.insertAt(els);
      board.zoomToFit(board.selected);
      onClose();
    } catch {
      setError("Couldn't read that. Start with \"flowchart TD\" and write links like A --> B.");
    }
  };
  return (
    <Modal width="640px" title={t("Mermaid to drawing")} className="padded" onClose={onClose}>
      <h2 className="modal-title">{t("Mermaid to drawing")}</h2>
      <CloseButton onClick={onClose} />
      <p className="muted">Works with Mermaid flowcharts.</p>
      <textarea className="field code" rows="12" spellCheck={false} aria-label="Flowchart text" value={source} onChange={(e) => setSource(e.target.value)} />
      {error && <p role="alert">{error}</p>}
      <div className="modal-buttons"><button type="button" className="plain-button primary" onClick={insert}>Insert</button></div>
    </Modal>
  );
}

function Palette({ onClose }) {
  const b = board;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const commands = [
    ["App", "Open", "open", `${MOD}+O`, () => act("open")],
    ["App", "Save to...", "save", `${MOD}+S`, () => act("save")],
    ["App", "Export image...", "exportImage", `${MOD}+Shift+E`, () => act("export")],
    ["App", "Share", "users", "", () => act("share")],
    ["App", "Help", "help", "?", () => act("help")],
    ["App", "Find on canvas", "search", `${MOD}+F`, () => act("search")],
    ["App", "Library", "book", "", () => b.set({ sidebar: "library" })],
    ["App", "Toggle light/dark theme", "moon", `${ALT}+Shift+D`, () => b.setPref({ theme: b.dark ? "light" : "dark" })],
    ["App", "Reset the canvas", "trash", `${MOD}+Delete`, () => act("reset")],
    ...TOOLS.map(([id, name, key]) => ["Tools", name, id, key, () => b.setTool(id)]),
    ["Tools", "Hand (panning tool)", "hand", "H", () => b.setTool("hand")],
    ["Tools", "Insert image", "image", "9", insertPicture],
    ...[["Frame tool", "frame", "F"], ["Web Embed", "embed", ""], ["Draw to shape", "autoshape", "Shift+X"], ["Laser pointer", "laser", "K"], ["Bucket fill", "bucket", "B"], ["Lasso selection", "lasso", ""]].map(([name, id, key]) => ["Tools", name, id, key, () => b.setTool(id)]),
    ["Tools", "Mermaid to drawing", "flowchart", "", () => act("mermaid")],
    ["Editor", "Undo", "undo", `${MOD}+Z`, () => b.undo()],
    ["Editor", "Redo", "redo", `${MOD}+Shift+Z`, () => b.redo()],
    ["Editor", "Zoom in", "plus", `${MOD}++`, b.zoomIn],
    ["Editor", "Zoom out", "minus", `${MOD}+-`, b.zoomOut],
    ["Editor", "Zoom to fit", "zoomFit", "Shift+1", () => b.zoomToFit()],
    ["Editor", "Reset zoom", "zoomReset", "Shift+0", b.resetZoom],
    ["Editor", "Toggle grid", "frame", `${MOD}+'`, () => b.setPref({ grid: !b.prefs.grid })],
    ["Editor", "Zen mode", "sun", `${ALT}+Z`, () => b.set({ zen: !b.zen })],
    ["Editor", "View mode", "hand", `${ALT}+R`, () => b.set({ viewMode: !b.viewMode, sel: new Set() })],
  ];
  const q = query.trim().toLowerCase();
  const shown = commands.filter(([, name]) => (name + t(name)).toLowerCase().includes(q));
  const run = (command) => (onClose(), command[4]());
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup.
    document.querySelector(".command.active")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const keys = (e) => {
    if (e.key === "ArrowDown") setAt((at + 1) % (shown.length || 1));
    else if (e.key === "ArrowUp") setAt((at - 1 + shown.length) % (shown.length || 1));
    else if (e.key === "Enter" && shown[at]) run(shown[at]);
    else return;
    e.preventDefault();
  };
  return (
    <Modal width="600px" title={t("Command palette")} className="palette-dialog" onClose={onClose}>
      <input className="field" autoFocus placeholder="Search menus, commands, and discover hidden gems" aria-label="Search commands" value={query} onChange={(e) => (setQuery(e.target.value), setAt(0))} onKeyDown={keys} />
      <div className="commands">
        {shown.map((command, i) => (
          <div key={command[1]}>
            {command[0] !== shown[i - 1]?.[0] && <div className="command-group">{command[0]}</div>}
            <button type="button" className={cx("command", i === at && "active")} onPointerMove={() => i !== at && setAt(i)} onClick={() => run(command)}>
              <Icon name={command[2]} /><span>{t(command[1])}</span>{command[3] && <kbd>{command[3]}</kbd>}
            </button>
          </div>
        ))}
        {!shown.length && <p className="muted center">No matching commands...</p>}
      </div>
    </Modal>
  );
}

function Dialogs() {
  const { dialog } = useBoard();
  if (!dialog) return null;
  const onClose = () => board.set({ dialog: null });
  switch (dialog.kind) {
    case "help": return <Help onClose={onClose} />;
    case "share": return <Share onClose={onClose} />;
    case "export": return <Export onClose={onClose} />;
    case "palette": return <Palette onClose={onClose} />;
    case "mermaid": return <Mermaid onClose={onClose} />;
    case "embed": return <EmbedPrompt done={dialog.done} onClose={onClose} />;
    case "reset": return <Confirm title="Clear canvas" text={board.room ? "This will clear the canvas for everyone in the room. Are you sure?" : "This will clear the whole canvas. Are you sure?"} label="Confirm" onDone={() => board.reset()} onClose={onClose} />;
    default: return null;
  }
}

// ---------------------------------------------------------------- things that sit on the canvas

function TextEditor() {
  const b = useBoard();
  const ref = useRef();
  const el = b.editing && b.els.find((o) => o.id === b.editing.id);
  const id = el?.id;
  useEffect(() => {
    if (!id) return;
    // Wait for the press that opened the editor to finish, or the canvas takes the focus back.
    const timer = setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    });
    return () => clearTimeout(timer);
  }, [id]);
  if (!el) return null;
  const { zoom, x, y } = b.view;
  const [mx, my] = S.center(el);
  const isText = b.editing.field === "text";
  const value = isText ? el.text : el.label;
  const lineHeight = el.fontSize * 1.25;
  let style;
  if (el.type === "frame") style = { left: (el.x + x) * zoom, top: (el.y + y) * zoom - 28, width: 200, height: 20, fontSize: 14, fontFamily: S.FONTS.sans, color: "#999" };
  else {
    const width = isText ? Math.max(el.width, el.fontSize) + 4 : S.labelArea(el).width;
    const height = isText ? el.height : S.wrapText(value, el, width).length * lineHeight;
    const [cxp, cyp] = isText ? [mx, my] : S.rotate(el.x + S.labelCenter(el)[0], el.y + S.labelCenter(el)[1], mx, my, el.angle);
    style = {
      left: (cxp + x) * zoom - width / 2 + (isText ? 2 : 0), top: (cyp + y) * zoom - height / 2, width, height,
      transform: `scale(${zoom}) rotate(${el.angle || 0}rad)`, font: S.fontOf(el), lineHeight: `${lineHeight}px`, color: el.strokeColor,
      textAlign: isText ? el.textAlign : "center", whiteSpace: isText ? "pre" : "pre-wrap", opacity: el.opacity / 100,
    };
  }
  return (
    <textarea
      ref={ref}
      className="text-editor"
      style={style}
      value={value}
      aria-label="Text"
      spellCheck={false}
      onChange={(e) => b.type(e.target.value)}
      onBlur={() => b.endEdit()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey || el.type === "frame"))) {
          e.preventDefault();
          b.endEdit();
        }
      }}
    />
  );
}

/** Address that works inside a frame; video pages have a separate one. */
function frameAddress(url) {
  const video = url.match(/^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)/);
  return video ? `https://www.youtube-nocookie.com/embed/${video[1]}` : url;
}

function Embeds() {
  const b = useBoard();
  const { x, y, zoom } = b.view;
  return b.els.filter((el) => el.type === "embed" && el.url).map((el) => (
    <iframe
      key={el.id}
      className="embed"
      title={el.url}
      src={frameAddress(el.url)}
      sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"
      referrerPolicy="no-referrer"
      loading="lazy"
      style={{ width: el.width, height: el.height, opacity: el.opacity / 100, transform: `translate(${(el.x + x) * zoom}px, ${(el.y + y) * zoom}px) scale(${zoom}) translate(${el.width / 2}px, ${el.height / 2}px) rotate(${el.angle}rad) translate(${-el.width / 2}px, ${-el.height / 2}px)` }}
    />
  ));
}

function Minimap() {
  const b = useBoard();
  const ref = useRef();
  const place = useRef();
  const [W, H] = [200, 140];
  useEffect(() => {
    const ctx = ref.current.getContext("2d");
    const { x, y, zoom } = b.view;
    const screen = { x1: -x, y1: -y, x2: b.size.width / zoom - x, y2: b.size.height / zoom - y };
    const all = S.extent([[screen.x1, screen.y1], [screen.x2, screen.y2], ...b.els.flatMap((el) => S.outline(el))]);
    const k = Math.min((W - 16) / (all.x2 - all.x1), (H - 16) / (all.y2 - all.y1));
    const ox = W / 2 - ((all.x1 + all.x2) / 2) * k;
    const oy = H / 2 - ((all.y1 + all.y2) / 2) * k;
    place.current = (px, py) => [(px - ox) / k, (py - oy) / k];
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = 1;
    for (const el of b.els) {
      ctx.beginPath();
      S.outline(el).forEach(([px, py], i) => ctx[i ? "lineTo" : "moveTo"](px * k + ox, py * k + oy));
      if (S.isClosed(el)) ctx.closePath();
      if (el.backgroundColor && el.backgroundColor !== "transparent" && S.isClosed(el)) { ctx.fillStyle = el.backgroundColor; ctx.fill(); }
      ctx.strokeStyle = el.strokeColor || "#999";
      ctx.stroke();
    }
    ctx.strokeStyle = "#6965db";
    ctx.strokeRect(screen.x1 * k + ox, screen.y1 * k + oy, (screen.x2 - screen.x1) * k, (screen.y2 - screen.y1) * k);
  });
  const go = (e) => {
    if (!e.buttons) return;
    const r = e.currentTarget.getBoundingClientRect();
    const [px, py] = place.current(e.clientX - r.left, e.clientY - r.top);
    const { zoom } = b.view;
    b.set({ view: { zoom, x: b.size.width / 2 / zoom - px, y: b.size.height / 2 / zoom - py } });
  };
  return <canvas ref={ref} className="minimap island" width={W * 2} height={H * 2} aria-label="Minimap" onPointerDown={go} onPointerMove={go} />;
}

function Stats() {
  const b = useBoard();
  const els = b.selected;
  const box = els.length ? S.bounds(els) : b.els.length ? S.bounds(b.els) : { x1: 0, y1: 0, x2: 0, y2: 0 };
  const rows = [
    ["Shapes", els.length || b.els.length],
    ["X", Math.round(box.x1)],
    ["Y", Math.round(box.y1)],
    ["Width", Math.round(box.x2 - box.x1)],
    ["Height", Math.round(box.y2 - box.y1)],
    ...(els.length === 1 ? [["Angle", `${Math.round(((els[0].angle || 0) * 180) / Math.PI)}°`]] : []),
  ];
  return (
    <div className="stats island">
      <strong>{els.length ? "Selection" : "Canvas"}</strong>
      {rows.map(([k, v]) => <div key={k}><span>{k}</span><span>{v}</span></div>)}
    </div>
  );
}

// ---------------------------------------------------------------- layouts

function Desktop({ welcome }) {
  const b = useBoard();
  const compact = b.size.width <= 1180;
  return (
    <div className={cx("regions", b.zen && "zen", b.sidebar && b.docked && "beside-sidebar")}>
      <div className="columns">
        <div className="column-left">
          <div className="region-menu">
            <MainMenu />
            {welcome && (
              <div className="decor decor-menu">
                <DecorArrow size={[41, 94]} line="M38.500 83.500c-14-2-17.800-10.500-21-22.500-3.200-12-5.500-39-5.500-48.500" head="m12 10.500 7.900 14.400L6 25.700z" />
                <div>{t("Export, preferences, languages, ...")}</div>
              </div>
            )}
          </div>
          {!b.viewMode && !b.zen && panelTypes(b).size > 0 && !b.editing?.fresh && <div className="panel island"><Panel /></div>}
        </div>
        <div className="column-center">{!b.viewMode && <Toolbar compact={compact} welcome={welcome} />}</div>
        <div className={cx("column-right", compact && "compact")}>
          <button type="button" className={cx("share-button", compact && "icon-only", b.room && "live")} title={t("Live collaboration...")} aria-label={t("Share")} onClick={() => act("share")}>{compact ? <Icon name="share" /> : t("Share")}</button>
          <LibraryButton />
        </div>
      </div>
      <footer>
        <section aria-labelledby="actions-title">
          <h2 className="visually-hidden" id="actions-title">Canvas actions</h2>
          <div className="zoom-actions">
            <ZoomMenu />
            <button type="button" className={cx("map-button", b.prefs.minimap && "active")} aria-label="Minimap" title="Minimap" aria-pressed={b.prefs.minimap} onClick={() => b.setPref({ minimap: !b.prefs.minimap })}><Icon name="map" /></button>
          </div>
          <UndoRedo />
          {b.prefs.minimap && <Minimap />}
        </section>
        <button type="button" className="shield" title="Your drawings stay in this browser" aria-label="Your drawings stay in this browser" onClick={() => b.notify("Your drawings stay in this browser. Nothing is sent anywhere.")}><Icon name="shield" /></button>
        <div className="region-help">
          {welcome && (
            <div className="decor decor-help">
              <div>{t("Shortcuts & help")}</div>
              <DecorArrow size={[85, 71]} line="M18 1.200c-5.300 13.100-5.500 33.500 3.300 42.300 8.800 8.800 33.300 12.300 42.400 13.500" head="m72.200 59.200-13.100-10-2.900 13.700z" />
            </div>
          )}
          <button type="button" className="square" aria-label={t("Help")} title={`${t("Help")} — ?`} onClick={() => act("help")}><Icon name="help" /></button>
        </div>
      </footer>
      {b.zen && <button type="button" className="exit-zen" onClick={() => b.set({ zen: false })}>Exit zen mode</button>}
      {b.prefs.stats && <Stats />}
    </div>
  );
}

const MOBILE_SHAPES = ["rectangle", "diamond", "ellipse"];
const MOBILE_LINES = ["arrow", "line"];

function Mobile() {
  const b = useBoard();
  const [sheet, setSheet] = useState(null);
  const [shape, setShape] = useState("rectangle");
  const [line, setLine] = useState("arrow");
  const types = panelTypes(b);
  const els = b.tool === "selection" ? b.selected : [];
  const noteOnly = types.size === 1 && types.has("note");
  const first = (key, fallback) => els.find((el) => el[key] !== undefined)?.[key] ?? fallback;
  const group = MOBILE_SHAPES.includes(b.tool) ? MOBILE_SHAPES : MOBILE_LINES.includes(b.tool) ? MOBILE_LINES : null;
  const choose = (id) => ((MOBILE_SHAPES.includes(id) ? setShape : setLine)(id), b.setTool(id));
  const selecting = b.tool === "selection";
  return (
    <>
      <div className="mobile-bottom">
        <div className="mobile-actions">
          {!b.viewMode && types.size > 0 && (
            <>
              {!types.has("bucket") && !(types.size === 1 && (types.has("image") || types.has("frame") || types.has("embed"))) && (
                <ColorPicker compact pen outline value={first("strokeColor", b.style.strokeColor)} palette={STROKE_PALETTE} label={t("Stroke")} onChange={(strokeColor) => b.setStyle({ strokeColor })} />
              )}
              {["rectangle", "diamond", "ellipse", "line", "freedraw", "note", "bucket"].some((k) => types.has(k)) && (
                <ColorPicker compact outline value={first("backgroundColor", noteOnly ? b.style.noteColor : b.style.backgroundColor)} palette={FILL_PALETTE} label={t("Background")} onChange={(c) => b.setStyle({ [noteOnly ? "noteColor" : "backgroundColor"]: c })} />
              )}
              <button type="button" className="mobile-action" aria-label="Style options" aria-haspopup="dialog" aria-expanded={!!sheet} onClick={(e) => setSheet(sheet ? null : e.currentTarget)}><Icon name="sliders" /></button>
              {els.length > 0 && <button type="button" className="mobile-action" aria-label={t("Delete")} onClick={() => b.remove()}><Icon name="trash" /></button>}
            </>
          )}
          <UndoRedo />
        </div>
        {sheet && types.size > 0 && <Popover anchor={sheet} onClose={() => setSheet(null)} className="panel"><Panel hideColors /></Popover>}
        {!b.viewMode && (
          <div className="mobile-toolbar island">
            {group && (
              <div className={cx("mobile-group island", group === MOBILE_LINES && "lines")}>
                {group.map((id) => <ToolButton key={id} id={id} name={TOOL_NAMES[id]} onClick={() => choose(id)} />)}
              </div>
            )}
            <ToolButton id="hand" name="Hand (panning tool)" />
            <ToolButton id="selection" name="Selection" icon={selecting ? "selection" : "lasso"} checked={selecting || b.tool === "lasso"} onClick={() => b.setTool(selecting ? "selection" : "lasso")} />
            <ToolButton id="freedraw" name="Draw" />
            <ToolButton id="eraser" name="Eraser" />
            <ToolButton id={shape} name={TOOL_NAMES[shape]} />
            <ToolButton id={line} name={TOOL_NAMES[line]} />
            <ToolButton id="text" name="Text" />
            <MoreMenu mobile />
          </div>
        )}
      </div>
      <div className="mobile-top"><MainMenu mobile /><LibraryButton /></div>
    </>
  );
}

const typing = (target) => target.closest?.("input, textarea, select, dialog");

export default function App() {
  const b = useBoard();
  const paper = useRef();
  const overlay = useRef();
  const [context, setContext] = useState(null);
  const mobile = b.size.width < 600;
  setLanguage(b.prefs.lang);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", b.dark);
  }, [b.dark]);

  useEffect(() => {
    const detach = b.attach(paper.current, overlay.current);
    // Text drawn before a font arrives would keep the fallback font.
    for (const font of Object.values(S.FONTS)) document.fonts.load(`20px ${font}`).then(b.requestPaint, () => {});
    const system = matchMedia("(prefers-color-scheme: dark)");
    const onSystem = () => b.emit();
    const onResize = () => b.resize(innerWidth, innerHeight);
    const onKey = (e) => {
      if (e.defaultPrevented || e.isComposing || b.dialog || typing(e.target)) return;
      if (e.target.closest?.("[role=menu]") && ["ArrowUp", "ArrowDown", "Enter", " ", "Escape"].includes(e.key)) return;
      if (e.target.tagName === "BUTTON" && ["Enter", " "].includes(e.key)) return;
      if (b.key(e, act)) e.preventDefault();
    };
    const onKeyUp = (e) => b.keyUp(e);
    const onCopy = (e) => {
      const data = !typing(e.target) && b.copyText();
      if (!data) return;
      e.preventDefault();
      b.clipboard = data;
      e.clipboardData.setData("text/plain", data);
      if (e.type === "cut") b.remove();
    };
    const onPaste = (e) => {
      if (typing(e.target) || b.viewMode) return;
      e.preventDefault();
      const picture = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
      if (picture) return b.addPicture(picture, b.toCanvas(...b.pointer));
      const data = e.clipboardData.getData("text/plain") || b.clipboard;
      if (data) b.pasteText(data);
    };
    const onDrop = (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      if (file.type.startsWith("image/")) {
        // A picture made here can carry its drawing; any other picture is inserted.
        return openFile(file).then((d) => b.load(d), () => b.addPicture(file, b.toCanvas(e.clientX, e.clientY)));
      }
      openDrawing(file);
    };
    const onDragOver = (e) => e.preventDefault();
    const onHide = () => b.saveTimer && b.persistNow();
    const onBlur = () => b.keyUp({ key: " " });
    const onHash = () => {
      const room = parseRoom(location.hash);
      if (room) {
        if (room.id === b.room?.id) return;
        if (!roomsReady) return b.notify("Live rooms aren't switched on yet: they need the address of an online database.");
        return b.enterRoom(room).catch((error) => b.notify(roomError(error)));
      }
      fromLink(location.hash).then(
        (drawing) => {
          if (!drawing) return;
          history.replaceState(null, "", location.pathname + location.search);
          b.load(drawing);
        },
        () => b.notify("That link doesn't contain a drawing we can read."),
      );
    };
    const onLeave = (e) => b.room?.unsent && e.preventDefault(); // asks before losing changes that haven't gone out
    onHash();
    const events = [[window, "resize", onResize], [window, "keydown", onKey], [window, "keyup", onKeyUp], [window, "blur", onBlur], [document, "copy", onCopy], [document, "cut", onCopy], [document, "paste", onPaste], [window, "drop", onDrop], [window, "dragover", onDragOver], [window, "pagehide", onHide], [window, "beforeunload", onLeave], [window, "hashchange", onHash], [system, "change", onSystem]];
    for (const [target, name, fn] of events) target.addEventListener(name, fn);
    return () => {
      detach();
      for (const [target, name, fn] of events) target.removeEventListener(name, fn);
    };
  }, [b]);

  const welcome = !b.els.length && b.tool === "selection" && !b.editing && !b.viewMode && !b.zen;
  return (
    <div className={cx("app", b.dark && "dark", mobile && "mobile")}>
      <canvas ref={paper} className="paper" aria-hidden="true" />
      <Embeds />
      <canvas
        ref={overlay}
        className="overlay"
        aria-label="Drawing canvas"
        onPointerDown={(e) => {
          if (document.activeElement !== document.body) document.activeElement?.blur();
          b.down(e);
        }}
        onPointerMove={b.move}
        onPointerUp={b.up}
        onPointerCancel={b.cancel}
        onDoubleClick={b.doubleClick}
        onContextMenu={(e) => {
          e.preventDefault();
          if (b.viewMode || b.drag) return;
          const el = b.topHit(...b.toCanvas(e.clientX, e.clientY), true);
          if (el && !b.sel.has(el.id)) b.select([el]);
          else if (!el) b.sel = new Set();
          b.emit();
          setContext({ x: e.clientX, y: e.clientY });
        }}
      >
        Drawing canvas
      </canvas>
      <TextEditor />
      {welcome && <Welcome mobile={mobile} />}
      {mobile ? <Mobile /> : <Desktop welcome={welcome} />}
      {b.viewMode && <button type="button" className="exit-view" onClick={() => b.set({ viewMode: false })}>Exit view mode</button>}
      {!b.zen && <People />}
      {b.joining && !b.dialog && <div className="toast" role="status">Joining the room...</div>}
      <Sidebar mobile={mobile} />
      {context && <ContextMenu at={context} onClose={() => setContext(null)} />}
      <Dialogs />
      {b.toast && <div className="toast" role="status">{b.toast}</div>}
    </div>
  );
}
