export interface Item {
  id: number; name: string; description: string;
  category_id: number; category_name: string;
  location_id: number | null; location_name: string | null;
  quantity: number; min_quantity: number; low_stock: boolean;
  image_url: string | null; created_at: string; updated_at: string;
}
export interface User {
  id: number; email: string; name: string; role: "admin" | "user";
  is_active: boolean; avatar_url: string | null; created_at: string;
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
  reason: string; operation_id: number | null; user_name: string | null; created_at: string;
}
export interface Stats {
  items_total: number; units_total: number; categories_total: number; locations_total: number;
  operations: Partial<Record<OpStatus, number>>; low_stock: Item[];
  recent_changes: Transaction[]; recent_operations: Operation[];
  changes_series: { date: string; changes: number; net: number }[];
  by_category: { name: string; units: number }[];
  by_location: { name: string; units: number }[];
}
export interface TrainingStats {
  images: number; boxes: number; corrected: number; target: number; minimum: number; ready: boolean;
  classes: { name: string; boxes: number; images: number; target: number }[];
}
export interface ModelInfo { weights: string; is_custom: boolean; loaded: boolean; error: string | null }
export interface Settings {
  confidence_threshold: number; max_image_px: number; model_weights: string; model: ModelInfo;
  known_only: boolean; min_area_pct: number;
}
export interface Monitoring {
  enabled: boolean; interval_minutes: number; started_at: string | null;
  last_capture_at: string | null; recent_operations: Operation[];
}
export interface Correction {
  detection_id: number; category_id?: number | null; quantity?: number; removed?: boolean;
}
export interface RetryOptions { focus?: "all" | "single"; known_only?: boolean }
