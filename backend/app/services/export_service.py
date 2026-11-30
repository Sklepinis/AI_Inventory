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
