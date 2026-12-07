function circle(context, x, y, radius) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
}

function sun(context, x, y, night) {
  context.fillStyle = night ? "#b5ccfa" : "#ffc75d";
  if (night) {
    context.beginPath();
    context.arc(x, y, 16, -1.97, 0.53, true);
    context.quadraticCurveTo(x - 12, y + 10, x - 6, y - 14.75);
    context.fill();
    return;
  }
  context.strokeStyle = "#ffc75d";
  context.lineWidth = 2.6;
  context.lineCap = "round";
  for (let ray = 0; ray < 8; ray++) {
    const angle = ray * Math.PI / 4;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    context.beginPath();
    context.moveTo(x + dx * 16, y + dy * 16);
    context.lineTo(x + dx * 21, y + dy * 21);
    context.stroke();
  }
  const light = context.createLinearGradient(x, y - 13, x, y + 13);
  light.addColorStop(0, "#ffe595");
  light.addColorStop(1, "#ffba52");
  context.fillStyle = light;
  circle(context, x, y, 12);
  context.fill();
}

function cloud(context, y) {
  const fill = context.createLinearGradient(0, y - 23, 0, y);
  fill.addColorStop(0, "#ffffff");
  fill.addColorStop(1, "#adc7e5");
  context.beginPath();
  context.moveTo(17, y);
  context.bezierCurveTo(5, y, 5, y - 17, 20, y - 17);
  context.bezierCurveTo(24, y - 30, 42, y - 30, 48, y - 16);
  context.bezierCurveTo(63, y - 16, 62, y, 49, y);
  context.closePath();
  context.fillStyle = fill;
  context.fill();
}

export function paintWeatherSymbol(canvas, code, night = false) {
  canvas.hidden = code === null;
  if (canvas.hidden) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = canvas.width / 64;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, 64, 64);
  if (code === 0) {
    sun(context, 32, 32, night);
    return;
  }
  if (code < 3) {
    sun(context, 25, 23, night);
    cloud(context, 53);
    return;
  }
  if (code === 3) {
    cloud(context, 46);
    return;
  }
  cloud(context, 40);
  context.lineWidth = 3;
  context.lineCap = "round";
  context.strokeStyle = "#6fbafb";
  if (code <= 48) {
    context.strokeStyle = "#a1b8d0";
    context.beginPath();
    context.moveTo(15, 47);
    context.lineTo(48, 47);
    context.moveTo(21, 54);
    context.lineTo(42, 54);
    context.stroke();
  } else if (code >= 95) {
    context.fillStyle = "#ffd266";
    context.beginPath();
    context.moveTo(33, 37);
    context.lineTo(24, 50);
    context.lineTo(32, 50);
    context.lineTo(29, 60);
    context.lineTo(43, 46);
    context.lineTo(35, 46);
    context.closePath();
    context.fill();
  } else if ((code >= 71 && code <= 77) || code >= 85) {
    context.fillStyle = "#8ebcea";
    for (const [x, y] of [[19, 48], [31, 55], [44, 48]]) {
      circle(context, x, y, 2.6);
      context.fill();
    }
  } else {
    context.beginPath();
    for (const x of [20, 32, 44]) {
      context.moveTo(x, 45);
      context.lineTo(x - 4, 53);
    }
    context.stroke();
  }
}

function chartBounds(width) {
  return { left: 30, span: Math.max(1, width - 47) };
}

export function chartHourAt(canvas, clientX) {
  const { left: pageX, width } = canvas.getBoundingClientRect();
  const { left, span } = chartBounds(width);
  return Math.max(0, Math.min(23, Math.round(23 * (clientX - pageX - left) / span)));
}

export function paintWeatherTimeline(canvas, hours, selectedHour, currentHour, weatherText) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  const colors = getComputedStyle(canvas);
  const color = name => colors.getPropertyValue("--wx-" + name).trim();
  const { left, span } = chartBounds(width);
  const top = 31;
  const bottom = height - 56;
  const rainBase = height - 25;
  const x = index => left + index * span / 23;
  const temperatures = hours.map(hour => hour.temperature).filter(Number.isFinite);
  const minimum = Math.min(...temperatures);
  const maximum = Math.max(...temperatures);
  const lo = Math.floor(minimum) - 1;
  const hi = Math.ceil(maximum) + 1;
  const y = value => bottom - (value - lo) * (bottom - top) / (hi - lo);
  function drawCentered(text, desiredX, baseline) {
    const half = context.measureText(text).width / 2 + 1;
    context.fillText(text, Math.max(half, Math.min(desiredX, width - half)), baseline);
  }

  context.font = "11px system-ui, sans-serif";
  context.fillStyle = color("text-muted");
  context.strokeStyle = color("border-default");
  context.textBaseline = "middle";
  if (currentHour >= 0) {
    context.globalAlpha = 0.07;
    context.fillRect(left, top, x(currentHour) - left, rainBase - top);
    context.globalAlpha = 1;
  }
  if (temperatures.length) {
    context.textAlign = "right";
    for (const tick of [lo, Math.round((lo + hi) / 2), hi]) {
      const tickY = y(tick);
      context.beginPath();
      context.moveTo(left, tickY);
      context.lineTo(left + span, tickY);
      context.stroke();
      context.fillText(tick + "°", left - 5, tickY);
    }
  } else {
    context.textAlign = "center";
    context.fillText(weatherText("暂无逐小时气温"), left + span / 2, (top + bottom) / 2, Math.max(1, span - 6));
  }
  context.textAlign = "center";
  for (const index of [0, 6, 12, 18, 23]) {
    context.fillText(hours[index].time.slice(11), x(index), height - 10);
  }

  const segments = [];
  let segment = [];
  hours.forEach((hour, index) => {
    if (hour.temperature !== null) segment.push([x(index), y(hour.temperature)]);
    else if (segment.length) {
      segments.push(segment);
      segment = [];
    }
  });
  if (segment.length) segments.push(segment);
  const trace = points => {
    context.moveTo(...points[0]);
    for (const point of points.slice(1)) context.lineTo(...point);
  };
  const accent = color("accent-soft-text");
  const rain = color("rain-text");
  const warm = color("warning-dot");
  const gradient = temperatures.length ? context.createLinearGradient(
    0, Math.min(y(maximum), y(minimum) - 1), 0, y(minimum),
  ) : null;
  if (gradient) {
    gradient.addColorStop(0, warm);
    gradient.addColorStop(0.45, accent);
    gradient.addColorStop(1, rain);
  }
  for (const points of segments) {
    context.beginPath();
    trace(points);
    context.lineTo(points.at(-1)[0], bottom);
    context.lineTo(points[0][0], bottom);
    context.closePath();
    context.globalAlpha = 0.11;
    context.fillStyle = gradient;
    context.fill();
    context.globalAlpha = 1;
    context.beginPath();
    trace(points);
    context.strokeStyle = gradient;
    context.lineWidth = 2.5;
    context.lineJoin = "round";
    context.stroke();
    if (points.length === 1) {
      circle(context, ...points[0], 2.8);
      context.fill();
    }
  }
  if (temperatures.length > 1 && minimum !== maximum) {
    for (const [temperature, ink] of [[minimum, rain], [maximum, warm]]) {
      const point = hours.findIndex(hour => hour.temperature === temperature);
      const cx = x(point);
      const cy = y(temperature);
      circle(context, cx, cy, 3.4);
      context.fillStyle = color("bg-panel");
      context.fill();
      context.strokeStyle = ink;
      context.lineWidth = 1.8;
      context.stroke();
      if (y(minimum) - y(maximum) < 28) continue;
      const displayTemperature = Math.round(temperature * 10) / 10;
      const text = weatherText(temperature === minimum ? "低" : "高") + " " + displayTemperature + "°";
      const textWidth = context.measureText(text).width + 8;
      const textX = Math.max(left, Math.min(cx - textWidth / 2, width - textWidth - 1));
      const textY = cy - 18;
      context.fillStyle = color("bg-panel");
      context.fillRect(textX, textY, textWidth, 14);
      context.fillStyle = color("text-primary");
      context.fillText(text, textX + textWidth / 2, textY + 7);
    }
  }

  const peakRain = Math.max(...hours.map(hour => hour.precipitationProbability ?? 0));
  const peakIndex = hours.findIndex(hour => hour.precipitationProbability === peakRain);
  const barWidth = Math.min(7, span / 35);
  hours.forEach(({ precipitationProbability }, index) => {
    if (precipitationProbability === null) return;
    const barHeight = Math.max(1, 22 * precipitationProbability / 100);
    context.fillStyle = rain;
    context.globalAlpha = index === peakIndex || index === selectedHour ? 0.95 : 0.54;
    context.fillRect(x(index) - barWidth / 2, rainBase - barHeight, barWidth, barHeight);
  });
  context.globalAlpha = 1;
  if (peakRain > 0) {
    context.fillStyle = rain;
    drawCentered(peakRain + "%", x(peakIndex), rainBase - 22 * peakRain / 100 - 6);
  }

  if (currentHour >= 0) {
    const nowX = x(currentHour);
    context.strokeStyle = accent;
    context.setLineDash([2, 3]);
    context.beginPath();
    context.moveTo(nowX, top);
    context.lineTo(nowX, rainBase);
    context.stroke();
    context.fillStyle = accent;
    drawCentered(weatherText("现在"), nowX, 8);
  }

  const cursorX = x(selectedHour);
  context.setLineDash([3, 3]);
  context.lineWidth = 1;
  context.strokeStyle = color("text-muted");
  if (selectedHour !== currentHour) {
    context.beginPath();
    context.moveTo(cursorX, top);
    context.lineTo(cursorX, rainBase);
    context.stroke();
  }
  context.setLineDash([]);
  const selected = hours[selectedHour].temperature;
  if (selected !== null) {
    circle(context, cursorX, y(selected), 4.4);
    context.fillStyle = color("bg-surface");
    context.fill();
    context.strokeStyle = accent;
    context.lineWidth = 2;
    context.stroke();
  }
}
