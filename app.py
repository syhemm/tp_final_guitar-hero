from flask import Flask, jsonify, render_template, request
from queue import Queue, Empty

from ble_link import BleLink

app = Flask(__name__)


# ==================== BUTTON EVENTS ====================

button_events = Queue()


def on_button(color):
    button_events.put(color)


ble_link = BleLink(on_button)


# ==================== ROUTES ====================

@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/status")
def api_status():
    return jsonify(ble_link.status())


@app.get("/api/buttons")
def api_buttons():
    buttons = []

    while True:
        try:
            buttons.append(button_events.get_nowait())
        except Empty:
            break

    return jsonify({
        "connected": ble_link.connected,
        "buttons": buttons
    })

@app.post("/api/game-state")
def api_game_state():
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({"error": "Invalid game state"}), 400

    score = data.get("score")
    combo = data.get("combo")
    lives = data.get("lives")
    event = data.get("event")

    if (
        type(score) is not int
        or type(combo) is not int
        or type(lives) is not int
        or not 0 <= score <= 999999
        or not 0 <= combo <= 9999
        or not 0 <= lives <= 5
        or event not in ("R", "H", "M", "E", "I")
    ):
        return jsonify({"error": "Invalid game state"}), 400

    if not ble_link.connected:
        return jsonify({"error": "ESP32 disconnected"}), 503

    message = f"S,{score},{combo},{lives},{event}"

    future = None

    try:
        future = ble_link.send(message)
        future.result(timeout=3)

        return jsonify({"success": True})

    except Exception as error:
        if future is not None:
            future.cancel()

        app.logger.warning("BLE send failed: %s", error)

        return jsonify({"error": "BLE transmission failed"}), 503


# ==================== START ====================

if __name__ == "__main__":
    ble_link.start()

    app.run(
        host="0.0.0.0",
        port=5000,
        debug=False,
        threaded=True
    )