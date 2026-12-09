from collections import defaultdict

from fastapi import WebSocket


class ConnectionManager:
    """WebSocket connections per organization: recognition status changes in real time.
    A message only ever reaches the browsers of the organization it belongs to."""

    def __init__(self):
        self.clients: dict[int, set[WebSocket]] = defaultdict(set)

    async def connect(self, ws: WebSocket, org_id: int):
        await ws.accept()
        self.clients[org_id].add(ws)

    def disconnect(self, ws: WebSocket, org_id: int):
        self.clients[org_id].discard(ws)

    async def broadcast(self, message: dict, org_id: int):
        for ws in list(self.clients.get(org_id, ())):
            try:
                await ws.send_json(message)
            except Exception:
                self.disconnect(ws, org_id)


manager = ConnectionManager()
