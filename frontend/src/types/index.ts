export interface Item {
  id: number; name: string; description: string;
  category_id: number; category_name: string;
  location_id: number | null; location_name: string | null;
  quantity: number; min_quantity: number; low_stock: boolean;
  cost_price: number | null; sale_price: number | null; // null = prices hidden for this user
  barcode: string | null; sku: string | null; unit: Unit; pack_size: number | null;
  variant_of_id: number | null; variant_of_name: string | null; variant_label: string | null;
  display_name: string; variants: number;
  image_url: string | null; created_at: string; updated_at: string;
}
export const UNITS = ["pcs", "box", "pack", "pair", "set", "kg", "g", "l", "ml", "m"] as const;
export type Unit = typeof UNITS[number];
export const UNIT_LABEL: Record<Unit, string> = {
  pcs: "pieces", box: "boxes", pack: "packs", pair: "pairs", set: "sets", kg: "kg", g: "g", l: "litres", ml: "ml", m: "metres",
};
/** 0 = hidden, 1 = view, 2 = edit */
export type Level = 0 | 1 | 2;
export interface User {
  id: number; email: string; name: string; role: "owner" | "admin" | "user";
  is_active: boolean; avatar_url: string | null; created_at: string;
  organization_id: number | null; organization_name: string | null;
  role_id: number | null; role_name: string | null;
  permission_overrides: Record<string, Level>;
}
export interface Me extends User { permissions: Record<string, Level>; totp_enabled: boolean; mfa_setup_required: boolean }
export interface AccessRole {
  id: number; name: string; description: string; permissions: Record<string, Level>; users: number;
}
export interface PermissionView { key: string; label: string; description: string; max: Level }
export interface PermissionTab { key: string; label: string; max: Level; views: PermissionView[] }
export interface Organization {
  id: number; name: string; is_active: boolean; created_at: string;
  users: number; admins: string[]; items: number;
}
export interface ItemPage { items: Item[]; total: number; page: number; page_size: number }
export interface Category {
  id: number; name: string; description: string;
  model_class: string | null; default_location_id: number | null;
}
export interface Location { id: number; name: string; description: string }
export interface Detection {
  id: number; class_name: string; category_id: number | null; confidence: number;
  bbox: number[]; quantity: number; low_confidence: boolean; removed: boolean;
}
export type OpStatus = "PROCESSING" | "PENDING_REVIEW" | "CONFIRMED" | "REJECTED" | "FAILED";
export interface Operation {
  id: number; status: OpStatus; source: "upload" | "camera" | "monitor"; error: string | null;
  model_version: string | null; confidence_threshold: number | null; user_name: string | null; created_at: string;
  focus: "all" | "single"; known_only: boolean; ignored: number;
  detections: Detection[]; counts: Record<string, number>; image_url: string | null;
}
export interface Transaction {
  id: number; item_id: number | null; item_name: string; old_quantity: number;
  new_quantity: number; difference: number; op_type: "recognition" | "manual";
  reason: string; operation_id: number | null; user_name: string | null;
  unit_price: number | null; created_at: string;
  movement: string; subtype: string | null; units: number | null; location_name: string | null; to_location_name: string | null;
  lot_code: string | null; expiry_date: string | null; reference: string | null;
}
/** Sections the user may not see come back as null. */
export interface Stats {
  items_total: number | null; units_total: number | null; categories_total: number | null;
  locations_total: number | null; stock_value: number | null;
  operations: Partial<Record<OpStatus, number>> | null; low_stock: Item[] | null;
  recent_changes: Transaction[] | null; recent_operations: Operation[] | null;
  changes_series: { date: string; changes: number; net: number }[] | null;
  by_category: { name: string; units: number }[] | null;
  by_location: { name: string; units: number }[] | null;
}
export interface TrainingStats {
  images: number; boxes: number; corrected: number; target: number; minimum: number; ready: boolean;
  classes: { name: string; boxes: number; images: number; target: number }[];
}
export interface ModelInfo { weights: string; is_custom: boolean; loaded: boolean; error: string | null }
export interface Settings {
  confidence_threshold: number; max_image_px: number; model_weights: string; model: ModelInfo;
  known_only: boolean; min_area_pct: number;
  count_decrease_is_sale: boolean; expiry_warning_days: number; digest_hour: number;
}
export interface Monitoring {
  enabled: boolean; interval_minutes: number; started_at: string | null;
  last_capture_at: string | null; recent_operations: Operation[];
}
export interface Correction {
  detection_id: number; category_id?: number | null; quantity?: number; removed?: boolean;
}
export interface RetryOptions { focus?: "all" | "single"; known_only?: boolean }

// ---- reports
export type WidgetType = "kpi" | "line" | "bar" | "donut" | "table";
export type WidgetSize = "sm" | "third" | "md" | "lg" | "full";
export interface Widget { id: string; metric: string; type: WidgetType; size: WidgetSize; title: string | null }
export interface ReportConfig {
  widgets: Widget[]; days: number; category_id: number | null; location_id: number | null;
}
export interface Report {
  key: string; name: string; description: string; config: ReportConfig; updated_at: string; can_edit: boolean;
}
export interface Metric {
  key: string; label: string; kind: "kpi" | "series" | "breakdown" | "table"; group: string;
  format: "number" | "money" | "percent"; types: WidgetType[]; money: boolean;
  description: string; formula: string;
}
/** the numbers a KPI was computed from (shown in its explanation) */
export interface CalcPart { label: string; value: number; format: "number" | "money" | "percent" }
export type WidgetData =
  | { value: number | null; previous: number | null; calc?: CalcPart[] }
  | { points: { label: string; value: number }[] }
  | { rows: { name: string; value: number }[] }
  | { columns: string[]; rows: (string | number)[][] }
  | { hidden: string }
  | { error: string };
export interface ReportData {
  period: { start: string; end: string; previous_start: string; bucket: "day" | "week" | "month" };
  widgets: Record<string, WidgetData>;
}

// ---- platform owner console
export interface Kpi { value: number | null; previous: number | null }
export interface SeriesPoint { label: string; value: number }
export interface OrgSummary {
  id: number; name: string; is_active: boolean; created_at: string; users: number; admins: string[];
  kpis: Record<string, Kpi>; last_activity: string | null;
  revenue_series: SeriesPoint[]; movements_series: SeriesPoint[]; recognitions_series: SeriesPoint[];
}
export interface PlatformOverview {
  period: { start: string; end: string };
  totals: {
    organizations: number; active_organizations: number; users: number; items: number; units: number;
    stock_value: number; revenue: Kpi; gross_profit: Kpi; movements: Kpi; recognitions: Kpi; low_stock: number;
  };
  series: { revenue: SeriesPoint[]; movements: SeriesPoint[]; recognitions: SeriesPoint[] };
  organizations: OrgSummary[];
}
export interface OrgUser {
  id: number; name: string; email: string; role: "admin" | "user"; is_active: boolean;
  role_name: string | null; created_at: string; last_activity: string | null;
}
export interface OrgDetail extends OrgSummary {
  series: Record<string, { points: SeriesPoint[] }>;
  breakdowns: Record<string, { rows: { name: string; value: number }[] }>;
  tables: Record<string, { columns: string[]; rows: (string | number)[][] }>;
  counts: { categories: number; locations: number; roles: { name: string; users: number }[] };
  user_list: OrgUser[];
}

// ---- teaching, audit
export interface TeachSample { id: number; category_id: number; image_url: string; bbox: number[]; width: number; height: number; created_at: string }
export interface TeachOverview {
  recommended: number; minimum: number; target: number;
  categories: { id: number; name: string; label: string; samples: number }[];
}
export interface AuditEntry {
  id: number; organization_id: number | null; organization_name: string | null; user_name: string;
  action: string; entity_type: string; entity_id: number | null; summary: string;
  changes: Record<string, [unknown, unknown]> | null; ip: string | null; created_at: string;
}
export interface AuditPageData { items: AuditEntry[]; total: number; page: number; page_size: number }

// ---- stock operations
export type Movement = "receive" | "sale" | "transfer" | "writeoff" | "stocktake" | "adjust" | "count";
export const MOVEMENT_LABEL: Record<Movement, string> = {
  receive: "Received", sale: "Sold", transfer: "Transferred", writeoff: "Written off", stocktake: "Stock-take", adjust: "Correction", count: "AI count",
};
export interface StockLotInfo { id: number; lot_code: string | null; expiry_date: string | null; quantity: number; received_at: string }
export interface StockLevel { location_id: number | null; location_name: string; quantity: number; lots: StockLotInfo[] }
export interface ItemStock { item_id: number; quantity: number; unit: string; locations: StockLevel[] }
export interface ExpiringLot {
  lot_id: number; item_id: number; item_name: string; unit: string; location_name: string | null; lot_code: string | null;
  expiry_date: string; days_left: number; quantity: number; value: number | null;
}
export interface StockTakeLine { id: number; item_id: number | null; item_name: string; expected: number; counted: number | null; difference: number | null; unit: string; barcode: string | null; value: number | null }
export interface StockTake {
  id: number; location_id: number | null; location_name: string; status: "open" | "applied" | "cancelled"; note: string;
  created_at: string; applied_at: string | null; lines?: StockTakeLine[]; counted: number; total: number; differences: number; value_difference: number | null;
}
export interface ReportSchedule {
  id: number; report_key: string; frequency: "daily" | "weekly" | "monthly"; weekday: number; day_of_month: number; hour: number;
  format: "xlsx" | "csv"; days: number; active: boolean; last_sent_at: string | null; created_at: string;
}
