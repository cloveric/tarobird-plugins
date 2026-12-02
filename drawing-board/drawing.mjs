export const boardWidth = 1200;
export const boardHeight = 900;
const undoLimit = 50;

function paintPaper(context) {
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, boardWidth, boardHeight);
}

export function paintSegment(context, stroke, from, to = from) {
  const color = stroke.color;
  context.beginPath();
  if (from.x === to.x && from.y === to.y) {
    context.fillStyle = color;
    context.arc(to.x, to.y, stroke.size / 2, 0, 2 * Math.PI);
    context.fill();
    return;
  }
  context.strokeStyle = color;
  context.lineWidth = stroke.size;
  context.lineCap = "round";
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.stroke();
}

function paintAction(context, action) {
  if (action.kind === "clear") {
    paintPaper(context);
    return;
  }
  paintSegment(context, action, action.points[0]);
  for (let i = 1; i < action.points.length; i++) {
    paintSegment(context, action, action.points[i - 1], action.points[i]);
  }
}

export class Drawing {
  constructor(canvas) {
    this.canvas = canvas;
    canvas.width = boardWidth;
    canvas.height = boardHeight;
    this.context = canvas.getContext("2d", { alpha: false });

    const base = document.createElement("canvas");
    base.width = boardWidth;
    base.height = boardHeight;
    this.base = base.getContext("2d", { alpha: false });
    this.baseHasInk = false;
    this.past = [];
    this.future = [];
    paintPaper(this.base);
    this.redraw();
  }

  get hasInk() {
    return this.past.at(-1)?.hasInk ?? this.baseHasInk;
  }

  redraw() {
    this.context.drawImage(this.base.canvas, 0, 0);
    for (const action of this.past) paintAction(this.context, action);
  }

  restore(bitmap) {
    this.base.drawImage(bitmap, 0, 0);
    this.baseHasInk = true;
    this.redraw();
  }

  record(action) {
    this.past.push(action);
    this.future.length = 0;
    if (this.past.length > undoLimit) {
      const oldest = this.past.shift();
      paintAction(this.base, oldest);
      this.baseHasInk = oldest.hasInk;
    }
  }

  clear() {
    const action = { kind: "clear", hasInk: false };
    paintAction(this.context, action);
    this.record(action);
  }

  undo() {
    if (!this.past.length) return false;
    this.future.push(this.past.pop());
    this.redraw();
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    const action = this.future.pop();
    this.past.push(action);
    paintAction(this.context, action);
    return true;
  }

  extend(stroke, point) {
    const previous = stroke.points.at(-1) ?? point;
    if (stroke.points.length && Math.hypot(point.x - previous.x, point.y - previous.y) < 0.5) return;
    paintSegment(this.context, stroke, previous, point);
    stroke.points.push(point);
  }
}
