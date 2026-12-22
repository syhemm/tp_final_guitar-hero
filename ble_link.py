import asyncio
import threading

from bleak import BleakClient, BleakScanner
from bleak.exc import BleakError


# ==================== BLE CONFIG ====================

DEVICE_NAME = "GuitarHero-ESP32"

SERVICE_UUID = "7b1f0001-3c4a-4d8e-9f2a-1a2b3c4d5e6f"
RX_UUID = "7b1f0002-3c4a-4d8e-9f2a-1a2b3c4d5e6f"
TX_UUID = "7b1f0003-3c4a-4d8e-9f2a-1a2b3c4d5e6f"

SCAN_TIMEOUT = 10.0
RECONNECT_DELAY = 2.0

BUTTON_COLORS = ("RED", "GREEN", "YELLOW", "BLUE")


# ==================== BLE LINK ====================

class BleLink:

    def __init__(self, on_button):
        self.connected = False

        self._on_button = on_button
        self._client = None
        self._loop = None

        self._thread = threading.Thread(
            target=lambda: asyncio.run(self._run_forever()),
            daemon=True
        )

    def start(self):
        self._thread.start()

    def status(self):
        return {
            "connected": self.connected
        }

    # ==================== DEVICE FILTER ====================

    @staticmethod
    def _is_game_device(device, advertisement):
        name = advertisement.local_name or device.name

        service_uuids = {
            uuid.lower()
            for uuid in advertisement.service_uuids
        }

        return (
            name == DEVICE_NAME
            and SERVICE_UUID in service_uuids
        )

    # ==================== RECONNECTION ====================

    async def _run_forever(self):
        self._loop = asyncio.get_running_loop()

        while True:
            try:
                await self._connect_and_listen()

            except (BleakError, OSError, asyncio.TimeoutError) as error:
                print(f"[BLE] Error: {error}")

            finally:
                self.connected = False
                self._client = None

            await asyncio.sleep(RECONNECT_DELAY)

    # ==================== CONNECTION ====================

    async def _connect_and_listen(self):
        print("[BLE] Searching for ESP32...")

        device = await BleakScanner.find_device_by_filter(
            self._is_game_device,
            timeout=SCAN_TIMEOUT
        )

        if device is None:
            print("[BLE] ESP32 not found.")
            return

        print(f"[BLE] Found: {device.address}")

        disconnected = asyncio.Event()

        async with BleakClient(
            device,
            timeout=10.0,
            disconnected_callback=lambda client: disconnected.set()
        ) as client:

            await client.start_notify(
                TX_UUID,
                self._handle_message
            )

            self._client = client
            self.connected = True

            print("[BLE] Connected to ESP32!")

            await disconnected.wait()

            print("[BLE] Disconnected from ESP32.")

    # ==================== RECEIVE ====================

    def _handle_message(self, characteristic, data):
        message = data.decode("utf-8", "ignore").strip()

        fields = message.split(",")

        if len(fields) != 2:
            return

        kind, color = fields

        if kind == "BTN" and color in BUTTON_COLORS:
            self._on_button(color)

    # ==================== SEND ====================

    async def _send(self, message):
        if self._client is None or not self._client.is_connected:
            raise RuntimeError("ESP32 is not connected.")

        await self._client.write_gatt_char(
            RX_UUID,
            message.encode("utf-8"),
            response=True
        )

    def send(self, message):
        if not self.connected or self._loop is None:
            raise RuntimeError("ESP32 is not connected.")

        future = asyncio.run_coroutine_threadsafe(
            self._send(message),
            self._loop
        )

        return future

# ==================== STANDALONE TEST ====================

if __name__ == "__main__":

    def on_button(color):
        print(f"Button pressed: {color}")

    ble_link = BleLink(on_button)
    ble_link.start()

    print("Type a message to send to the ESP32.")
    print("Press Ctrl+C to stop.")

    try:
        while True:
            message = input()

            if message:
                try:
                    ble_link.send(message).result(timeout=5)

                except Exception as error:
                    print(f"[BLE] Send failed: {error}")

    except KeyboardInterrupt:
        print("\nProgram stopped.")