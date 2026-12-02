export const boardWidth = 1200;
export const boardHeight = 900;
export const layerLimit = 6;
export const brushes = ["pen", "pencil", "marker", "watercolor", "eraser"];
export const shapes = ["line", "arrow", "rectangle", "ellipse"];
const undoLimit = 50;

export function paperCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = boardWidth;
  canvas.height = boardHeight;
  return canvas;
}

function wipe(context) {
  context.clearRect(0, 0, boardWidth, boardHeight);
}

function composite(context, canvas, opacity = 1, erase = false) {
  context.save();
  context.globalAlpha = opacity;
  if (erase) context.globalCompositeOperation = "destination-out";
  context.drawImage(canvas, 0, 0);
  context.restore();
}

function grain(seed) {
  let value = seed | 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) | 0;
    return (value >>> 0) / 4294967296;
  };
}

function disc(context, x, y, radius) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

function stamp(context, action, { x, y, p }, index) {
  const radius = action.size / 2 * p;
  context.fillStyle = action.color;
  if (action.tool === "marker") {
    context.save();
    context.translate(x, y);
    context.rotate(-0.28);
    context.fillRect(-radius, -radius * .58, radius * 2, radius * 1.16);
    context.restore();
  } else if (action.tool === "pencil") {
    const random = grain(index * 7499 + Math.round(x * 237 + y * 823));
    const count = Math.ceil(Math.min(48, Math.max(8, radius * 3.2)));
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const offset = Math.sqrt(random()) * radius;
      context.globalAlpha = .14 + random() * .5;
      disc(context, x + Math.cos(angle) * offset, y + Math.sin(angle) * offset, .33 + random() * Math.max(.52, radius * .095));
    }
    context.globalAlpha = 1;
  } else if (action.tool === "watercolor") {
    const random = grain(index * 1699 + 71);
    const wetRadius = radius * (.90 + random() * .20);
    const cx = x + radius * (random() - .5) * .13;
    const cy = y + radius * (random() - .5) * .13;
    const wash = context.createRadialGradient(cx, cy, 0, cx, cy, wetRadius);
    wash.addColorStop(0, action.color + "24");
    wash.addColorStop(.57, action.color + "21");
    wash.addColorStop(.8, action.color + "17");
    wash.addColorStop(1, action.color + "00");
    context.fillStyle = wash;
    disc(context, cx, cy, wetRadius);
    context.fillStyle = action.color;
    context.globalAlpha = .105;
    for (let i = 0; i < 8; i++) {
      const angle = random() * Math.PI * 2;
      const offset = Math.sqrt(random()) * radius * .84;
      disc(context, cx + Math.cos(angle) * offset, cy + Math.sin(angle) * offset, .3 + radius * random() * .061);
    }
    context.globalAlpha = 1;
  } else {
    disc(context, x, y, radius);
  }
}

function stepStroke(context, action, point, progress) {
  const spacing = action.tool === "marker" ? .045 : .115;
  const step = Math.max(.48, action.size * spacing);
  const last = progress.last;
  if (!last) {
    stamp(context, action, point, progress.index++);
    progress.remaining = step;
  } else {
    const length = Math.hypot(point.x - last.x, point.y - last.y);
    let at = progress.remaining;
    for (; at <= length; at += step) {
      const weight = at / length;
      stamp(context, action, {
        x: last.x + (point.x - last.x) * weight,
        y: last.y + (point.y - last.y) * weight,
        p: last.p + (point.p - last.p) * weight,
      }, progress.index++);
    }
    progress.remaining = at - length;
  }
  progress.last = point;
}

function paintShape(context, action) {
  const [a, b] = action.points;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return;
  context.lineWidth = action.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = context.fillStyle = action.color;
  context.beginPath();
  if (action.tool === "rectangle") {
    context.rect(a.x, a.y, dx, dy);
  } else if (action.tool === "ellipse") {
    if (!dx || !dy) return;
    context.ellipse(a.x + dx / 2, a.y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, 2 * Math.PI);
  } else {
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    if (action.tool === "arrow") {
      const angle = Math.atan2(dy, dx);
      const head = Math.min(distance * .47, Math.max(18, action.size * 3.8));
      for (const offset of [-.50, .50]) {
        context.moveTo(b.x, b.y);
        context.lineTo(b.x - head * Math.cos(angle + offset), b.y - head * Math.sin(angle + offset));
      }
    }
  }
  if (action.fill && (action.tool === "rectangle" || action.tool === "ellipse")) context.fill();
  context.stroke();
}

function paintText(context, action) {
  const [{ x, y }] = action.points;
  const size = Math.max(8, action.size);
  context.font = size + "px system-ui, sans-serif";
  context.textBaseline = "top";
  context.fillStyle = action.color;
  const lines = action.text.split("\n");
  for (let i = 0; i < lines.length; i++) context.fillText(lines[i], x, y + size * i * 1.24);
}

function initialState() {
  return { active: "layer-1", transparent: false, layers: [{ id: "layer-1", name: "图层 1", visible: true, image: null, actions: [] }] };
}

export class Drawing {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.mask = paperCanvas().getContext("2d");
    this.scratch = paperCanvas().getContext("2d");
    this.cache = new Map();
    this.state = initialState();
    this.past = [];
    this.future = [];
    this.live = null;
  }

  get layer() {
    return this.state.layers.find(layer => layer.id === this.state.active);
  }

  get hasInk() {
    return this.state.layers.some(layer => layer.visible && (layer.image || layer.actions.length));
  }

  select(id) {
    this.state = { ...this.state, active: id };
  }

  change(state) {
    this.past.push(this.state);
    if (this.past.length > undoLimit) this.past.shift();
    this.future.length = 0;
    this.state = state;
    this.redraw();
  }

  changeLayer(id, patch) {
    const layers = this.state.layers.map(layer => layer.id === id ? { ...layer, ...patch } : layer);
    this.change({ ...this.state, layers });
  }

  replace(state) {
    this.state = state;
    this.past.length = 0;
    this.future.length = 0;
    this.cache.clear();
    this.redraw();
  }

  undo() {
    if (!this.past.length) return false;
    this.future.push(this.state);
    this.state = this.past.pop();
    this.redraw();
    return true;
  }

  redo() {
    if (!this.future.length) return false;
    this.past.push(this.state);
    this.state = this.future.pop();
    this.redraw();
    return true;
  }

  begin(action) {
    wipe(this.mask);
    this.live = { action, progress: { last: null, remaining: 0, index: 0 } };
    const point = action.points[0];
    if (brushes.includes(action.tool)) stepStroke(this.mask, action, point, this.live.progress);
    else if (action.tool === "text") paintText(this.mask, action);
    this.redraw();
  }

  extend(point) {
    const { action, progress } = this.live;
    if (brushes.includes(action.tool)) {
      const last = action.points.at(-1);
      if (Math.hypot(point.x - last.x, point.y - last.y) < .48) return;
      action.points.push(point);
      stepStroke(this.mask, action, point, progress);
    } else {
      action.points[1] = point;
      wipe(this.mask);
      paintShape(this.mask, action);
    }
  }

  end(commit) {
    if (!this.live) return false;
    const { action } = this.live;
    this.live = null;
    if (commit) {
      this.changeLayer(this.layer.id, { actions: [...this.layer.actions, action] });
    } else {
      this.redraw();
    }
    return commit;
  }

  layerContext(layer) {
    const previous = this.cache.get(layer.id);
    if (previous?.actions === layer.actions && previous.image === layer.image) return previous.context;
    const context = previous?.context ?? paperCanvas().getContext("2d");
    let start = 0;
    if (previous?.image === layer.image && previous.actions.length + 1 === layer.actions.length
      && previous.actions.every((action, index) => action === layer.actions[index])) {
      start = previous.actions.length;
    } else {
      wipe(context);
      if (layer.image) context.drawImage(layer.image.bitmap, 0, 0);
    }
    for (const action of layer.actions.slice(start)) {
      wipe(this.scratch);
      if (brushes.includes(action.tool)) {
        const progress = { last: null, remaining: 0, index: 0 };
        for (const point of action.points) stepStroke(this.scratch, action, point, progress);
      } else if (action.tool === "text") {
        paintText(this.scratch, action);
      } else {
        paintShape(this.scratch, action);
      }
      composite(context, this.scratch.canvas, action.opacity, action.tool === "eraser");
    }
    this.cache.set(layer.id, { actions: layer.actions, image: layer.image, context });
    return context;
  }

  redraw() {
    const ids = new Set(this.state.layers.map(layer => layer.id));
    for (const id of this.cache.keys()) if (!ids.has(id)) this.cache.delete(id);

    // Prepare each committed layer before scratch is reused for the in-progress layer.
    const visible = this.state.layers.filter(layer => layer.visible)
      .map(layer => [layer.id, this.layerContext(layer).canvas]);
    wipe(this.context);
    for (const [id, canvas] of visible) {
      if (this.live && id === this.state.active) {
        const { opacity, tool } = this.live.action;
        wipe(this.scratch);
        composite(this.scratch, canvas);
        composite(this.scratch, this.mask.canvas, opacity, tool === "eraser");
        composite(this.context, this.scratch.canvas);
      } else {
        composite(this.context, canvas);
      }
    }
  }

  png(transparent) {
    const canvas = paperCanvas();
    const context = canvas.getContext("2d");
    if (!transparent) {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, boardWidth, boardHeight);
    }
    context.drawImage(this.canvas, 0, 0);
    return canvas;
  }
}
