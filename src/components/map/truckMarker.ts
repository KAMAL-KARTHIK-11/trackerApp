import L from 'leaflet';

/**
 * Distinct high-contrast color palette assigned per registered vehicle.
 * Supports 8+ simultaneous vehicles with easy visual separation.
 */
export const VEHICLE_TRUCK_COLORS = [
  '#0F2557', // deep navy
  '#059669', // emerald
  '#2563EB', // royal blue
  '#D97706', // amber
  '#7C3AED', // violet
  '#DC2626', // crimson
  '#0891B2', // cyan
  '#DB2777', // magenta
] as const;

export function getVehicleColor(vehicleIndex: number): string {
  const safeIdx = Math.abs(vehicleIndex) % VEHICLE_TRUCK_COLORS.length;
  return VEHICLE_TRUCK_COLORS[safeIdx];
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusDotColor(tone: 'green' | 'amber' | 'red' | 'slate'): string {
  switch (tone) {
    case 'green':
      return '#10B981';
    case 'amber':
      return '#F59E0B';
    case 'red':
      return '#EF4444';
    default:
      return '#64748B';
  }
}

export interface TruckIconParams {
  label: string;
  bodyColor: string;
  tone: 'green' | 'amber' | 'red' | 'slate';
  bearing?: number | null;
  isSelected: boolean;
}

/**
 * Builds a top-down custom truck SVG Leaflet DivIcon.
 * Only the truck SVG rotates with GPS heading/bearing; the vehicle label stays upright.
 */
export function createTruckDivIcon({
  label,
  bodyColor,
  tone,
  bearing,
  isSelected,
}: TruckIconParams): L.DivIcon {
  const safeLabel = escapeHtml(label);
  const dotColor = statusDotColor(tone);
  const hasBearing = bearing != null && Number.isFinite(bearing);
  const rotationDeg = hasBearing ? Math.round(((bearing % 360) + 360) % 360) : 0;
  const scale = isSelected ? 1.12 : 1;
  const halo = isSelected
    ? `box-shadow: 0 0 0 4px rgba(15,37,87,0.28), 0 4px 12px rgba(15,23,42,0.32);`
    : `box-shadow: 0 3px 8px rgba(15,23,42,0.28);`;
  const badgeBg = isSelected ? '#0F2557' : '#FFFFFF';
  const badgeText = isSelected ? '#FFFFFF' : '#0F172A';
  const badgeBorder = isSelected ? '#FFFFFF' : '#CBD5E1';

  // Top-down truck facing UP (0 deg = North), rotated clockwise by GPS bearing.
  const truckSvg = `
    <svg width="30" height="36" viewBox="0 0 30 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <!-- Tires -->
      <rect x="2" y="7" width="3.5" height="7" rx="1.2" fill="#1E293B"/>
      <rect x="24.5" y="7" width="3.5" height="7" rx="1.2" fill="#1E293B"/>
      <rect x="2" y="23" width="3.5" height="8" rx="1.2" fill="#1E293B"/>
      <rect x="24.5" y="23" width="3.5" height="8" rx="1.2" fill="#1E293B"/>
      <!-- Cargo Box -->
      <rect x="5" y="12.5" width="20" height="20.5" rx="3" fill="${bodyColor}" stroke="#FFFFFF" stroke-width="1.6"/>
      <line x1="8" y1="16" x2="22" y2="16" stroke="rgba(255,255,255,0.45)" stroke-width="1.2" stroke-linecap="round"/>
      <line x1="8" y1="29.5" x2="22" y2="29.5" stroke="rgba(255,255,255,0.35)" stroke-width="1.2" stroke-linecap="round"/>
      <!-- Cab -->
      <path d="M6.5 12.5V6.8C6.5 4.3 8.4 2.5 11 2.5H19C21.6 2.5 23.5 4.3 23.5 6.8V12.5H6.5Z" fill="${bodyColor}" stroke="#FFFFFF" stroke-width="1.6"/>
      <!-- Windshield -->
      <path d="M8.7 8.4C8.7 6.8 9.9 5.6 11.5 5.6H18.5C20.1 5.6 21.3 6.8 21.3 8.4V10.1H8.7V8.4Z" fill="#BAE6FD" stroke="#0F172A" stroke-width="0.7"/>
      <!-- Headlights indicating front direction -->
      <rect x="8.5" y="2.4" width="3.4" height="1.8" rx="0.8" fill="#FEF08A"/>
      <rect x="18.1" y="2.4" width="3.4" height="1.8" rx="0.8" fill="#FEF08A"/>
    </svg>
  `;

  const html = `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;pointer-events:auto;user-select:none;transform:scale(${scale});transform-origin:center 26px;">
      <div style="margin-bottom:2px;padding:2px 7px;border-radius:7px;background:${badgeBg};color:${badgeText};border:1px solid ${badgeBorder};font-size:10.5px;font-weight:700;line-height:1.2;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.18);">
        <span style="display:inline-block;width:6px;height:6px;border-radius:9999px;background:${dotColor};margin-right:4px;vertical-align:middle;"></span>${safeLabel}
      </div>
      <div style="position:relative;width:36px;height:36px;display:flex;align-items:center;justify-content:center;border-radius:9999px;background:rgba(255,255,255,0.9);${halo}">
        <div style="display:flex;align-items:center;justify-content:center;transform:rotate(${rotationDeg}deg);transition:transform 0.45s ease-out;">
          ${truckSvg}
        </div>
      </div>
    </div>
  `;

  return L.divIcon({
    className: 'svt-truck-marker-wrap',
    html,
    iconSize: [120, 62],
    iconAnchor: [60, 42],
    popupAnchor: [0, -34],
  });
}

export function createDestinationDivIcon(label: string, radiusKm: number): L.DivIcon {
  const safeLabel = escapeHtml(`${label} (${radiusKm} km)`);
  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;user-select:none;">
      <div style="margin-bottom:3px;padding:2px 8px;border-radius:7px;background:#0F172A;color:#FFFFFF;border:1px solid #FFFFFF;font-size:10.5px;font-weight:600;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.28);">
        ${safeLabel}
      </div>
      <div style="width:28px;height:28px;border-radius:9999px;background:#0F2557;border:2px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
          <circle cx="12" cy="10" r="3"/>
        </svg>
      </div>
    </div>
  `;
  return L.divIcon({
    className: 'svt-destination-marker-wrap',
    html,
    iconSize: [140, 56],
    iconAnchor: [70, 42],
    popupAnchor: [0, -34],
  });
}

export function createOwnerPinDivIcon(): L.DivIcon {
  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;user-select:none;pointer-events:auto;">
      <div style="margin-bottom:2px;padding:1px 6px;border-radius:9999px;background:#1D4ED8;color:#FFFFFF;border:1.5px solid #FFFFFF;font-size:9.5px;font-weight:800;letter-spacing:0.04em;line-height:1.25;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.28);">
        ME
      </div>
      <div style="width:18px;height:18px;border-radius:9999px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(59,130,246,0.3), 0 2px 8px rgba(15,23,42,0.32);"></div>
    </div>
  `;
  return L.divIcon({
    className: 'svt-owner-marker-wrap',
    html,
    iconSize: [56, 44],
    iconAnchor: [28, 33],
    popupAnchor: [0, -28],
  });
}

export function createOwnerManualPinDivIcon(): L.DivIcon {
  const html = `
    <div style="display:flex;flex-direction:column;align-items:center;user-select:none;pointer-events:auto;">
      <div style="margin-bottom:2px;padding:1px 6px;border-radius:7px;background:#475569;color:#FFFFFF;border:1px solid #FFFFFF;font-size:9.5px;font-weight:700;line-height:1.25;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.25);">
        Owner Pin
      </div>
      <div style="width:16px;height:16px;border-radius:9999px;background:#475569;border:2px solid #FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;">
        <span style="width:4px;height:4px;border-radius:9999px;background:#FFFFFF;display:block;"></span>
      </div>
    </div>
  `;
  return L.divIcon({
    className: 'svt-owner-marker-wrap',
    html,
    iconSize: [80, 42],
    iconAnchor: [40, 32],
    popupAnchor: [0, -26],
  });
}
