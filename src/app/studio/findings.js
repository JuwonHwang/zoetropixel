// Engine findings (engine/src/diagnose.rs) as sentences in the UI language. A finding carries its values in `args`;
// its English `message` is for the agent and is shown only when the code has no sentence here.
import { t } from "../../i18n/i18n.js";

const SIDES = { top: "top edge", bottom: "bottom edge", left: "left edge", right: "right edge" };
const sides = (list) => (list ?? []).map((s) => t(SIDES[s] ?? s)).join(", ");

const TEXT = {
	"model.eye_detail": a => t("The face is {width} pixels wide. Try two-tone eyes with a gap.", a),
	"model.trunk_gap": a => t("Check the abrupt change in torso width at row {row}.", a),
	"model.mask_overlap": a => t("Pixel masks overlap in front at {res}px. Check spacing and size ranges.", a),
	"model.mask_hidden": a => t("Hidden pixel masks at {res}px on shapes {shapes}. Check placement, hair and surface part.", { ...a, shapes: a.shapes.join(", ") }),
	"clip.mask_flicker": a => t("A pixel mask disappears for a frame at {angle}° (frames {frames}). Check for flicker.", a),
	"model.empty": (a) => t("Nothing is drawn in the frame at {at}.", { at: (a.at ?? []).join(", ") }),
	"model.cut": (a) => t("The rest pose reaches the edge of the {res}×{res} px frame and is cut off: {at}. Make the frame span larger or move the pivot.", { res: a.res, at: (a.at ?? []).map((x) => `${x.angle}° (${sides(x.sides)})`).join("; ") }),
	"model.small": (a) => t("The figure is at most {tallest} px tall in the {res} px frame. Make the frame span smaller.", a),
	"model.ground": (a) => (a.side === "below" ? t("Seen from the side, the rest pose reaches {px} px below the ground line.", a) : t("Seen from the side, the rest pose ends {px} px above the ground line.", a)),
	"model.axis": (a) => (a.side === "left" ? t("Pivot X is {x}, so the turning axis is {px} px left of the frame's middle. Set pivot X to 0.5.", a) : t("Pivot X is {x}, so the turning axis is {px} px right of the frame's middle. Set pivot X to 0.5.", a)),
	"clip.cut": (a) => t("The motion reaches the edge of the {res}×{res} px frame and is cut off: {at}.", { res: a.res, at: (a.at ?? []).map((x) => t("{angle}° frames {frames} ({sides})", { angle: x.angle, frames: x.frames, sides: sides(x.sides) })).join("; ") }),
	"clip.seam": (a) => t("The loop does not close: {seam} px change between the last frame and the first, against at most {inner} px between other neighboring frames.", a),
	"clip.sink": (a) => t("Seen from the side, the figure goes up to {px} px below the ground line in frames {frames}.", a),
	"clip.float": (a) => t("Seen from the side, the figure never comes closer than {min} px to the ground line (highest: {max} px above it).", a),
	"clip.move": (a) => t("The figure travels: bone {bone} is {d} units ({px} px) from its place at {t} s, more than the {tol} units ({pct}% of the frame) a pose may shift it.", a),
	"clip.joint": (a) => t("These bones are moved away from their joint (units): {bones}.", a),
	"clip.stretch": (a) => t("Bone {bone} has stretch {stretch} at {t} s (allowed: 0.3 to 3).", a),
	"clip.reach": (a) => t("The IK target of {chain} at {t} s is {d} units from the joint, but the chain is {reach} long.", a),
};

// a number and its unit stay on one line
const keepUnits = (s) => s.replace(/(\d) (?=(px|s|units)\b)/g, "$1\u00a0");
export const findingText = (f) => keepUnits(f.args && TEXT[f.code] ? TEXT[f.code](f.args) : f.message);
