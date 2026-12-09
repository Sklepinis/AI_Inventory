import io

import pandas as pd


class ExportService:
    """Building CSV / XLSX files."""

    @staticmethod
    def to_csv(rows: list[dict]) -> bytes:
        # utf-8-sig so that Excel displays non-ASCII characters correctly
        return pd.DataFrame(rows).to_csv(index=False).encode("utf-8-sig")

    @staticmethod
    def to_xlsx(rows: list[dict]) -> bytes:
        buf = io.BytesIO()
        pd.DataFrame(rows).to_excel(buf, index=False, engine="openpyxl")
        return buf.getvalue()

    @staticmethod
    def sheets_to_xlsx(sheets: dict[str, list[dict]]) -> bytes:
        """One worksheet per table."""
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as xw:
            for name, rows in sheets.items():
                pd.DataFrame(rows).to_excel(xw, sheet_name=name, index=False)
        return buf.getvalue()

    @staticmethod
    def sheets_to_csv(sheets: dict[str, list[dict]]) -> bytes:
        """All tables in one CSV, each under its own title line."""
        parts = []
        for name, rows in sheets.items():
            parts.append(f"{name}\n" + pd.DataFrame(rows).to_csv(index=False))
        return "\n".join(parts).encode("utf-8-sig")
