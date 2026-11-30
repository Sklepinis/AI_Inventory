import { useCallback, useEffect, useState } from "react";
import { http } from "../services/api";
import { Category, Location } from "../types";

/** Categories and storage locations (used in filters and forms). */
export function useCatalog() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const reload = useCallback(async () => {
    const [c, l] = await Promise.all([http.get("/api/categories"), http.get("/api/locations")]);
    setCategories(c.data); setLocations(l.data);
  }, []);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  return { categories, locations, reload };
}
