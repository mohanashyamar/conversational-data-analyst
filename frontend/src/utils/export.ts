import type { TableSpec } from '@cda/shared';

export async function copyText(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
}

export function tableToCsv(table: TableSpec): string {
  const header = table.columns.map((column) => escapeCsv(column.label)).join(',');
  const rows = table.rows.map((row) =>
    table.columns.map((column) => escapeCsv(row[column.key] ?? '')).join(','),
  );
  return [header, ...rows].join('\n');
}

export function tableToJson(table: TableSpec): string {
  return JSON.stringify(table.rows, null, 2);
}

function escapeCsv(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export async function copyChartPng(container: HTMLElement): Promise<void> {
  const svg = container.querySelector('svg');
  if (!svg) {
    throw new Error('No chart is available to copy.');
  }

  const clone = svg.cloneNode(true) as SVGSVGElement;
  const bbox = svg.getBoundingClientRect();
  clone.setAttribute('width', String(bbox.width));
  clone.setAttribute('height', String(bbox.height));
  const xml = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bbox.width * 2));
    canvas.height = Math.max(1, Math.round(bbox.height * 2));
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas is unavailable.');
    }
    context.scale(2, 2);
    context.fillStyle = getComputedStyle(document.body).getPropertyValue('--surface') || '#ffffff';
    context.fillRect(0, 0, bbox.width, bbox.height);
    context.drawImage(image, 0, 0, bbox.width, bbox.height);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error('Could not encode the chart image.'));
      }, 'image/png');
    });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not render the chart image.'));
    image.src = url;
  });
}
