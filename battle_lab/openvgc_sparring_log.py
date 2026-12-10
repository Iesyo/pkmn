"""Compact Sparring battle log, derived only from the public action snapshots.

No raw inspect, rival bench data, guessed causes, or hidden RNG. Frame indexes
let the UI reveal entries in step with the existing playback.
"""
import math
import re

STAT_NAMES = ("Atk", "Def", "SpA", "SpD", "Spe", "Acc", "Eva")
OWN_STATUS = ("", "burn", "freeze", "paralysis", "poison", "toxic", "sleep")
STATUS = {"burn":"quemadura", "freeze":"congelación", "paralysis":"parálisis",
          "poison":"envenenamiento", "toxic":"envenenamiento grave", "sleep":"sueño"}
SIDE_EFFECTS = {"tailwind":"Tailwind", "reflect":"Reflect", "light_screen":"Light Screen",
                "aurora_veil":"Aurora Veil", "safeguard":"Safeguard"}
WEATHER = {"Sun":"Sol", "Rain":"Lluvia", "Sand":"Tormenta de arena", "Snow":"Nieve",
           "Hail":"Granizo", "DesolateLand":"Desolate Land", "PrimordialSea":"Primordial Sea",
           "DeltaStream":"Delta Stream"}


def side_timers(state, side):
    """Only the known public, timed side conditions exposed by inspect v0.3.0."""
    return {k: state["sides"][side]["conds"][k] for k in SIDE_EFFECTS
            if k in state["sides"][side]["conds"]}


def effects(view):
    field = view["field"]
    out = {}
    for key, label, count in (("weather", "", "weather_turns"), ("terrain", " Terrain", "terrain_turns")):
        name = field.get(key)
        if name and name not in ("None", "Clear"):
            out[key] = (WEATHER.get(name, name) + label if key == "weather" else name + label, field.get(count))
    for key, name in (("trick_room", "Trick Room"), ("gravity", "Gravity")):
        if field.get(key, 0):
            out[key] = (name, field[key])
    for side, timers in (("propio", view["own"].get("conds", {})), ("rival", view.get("opponent_conds", {}))):
        for k, label in SIDE_EFFECTS.items():
            if timers.get(k, 0):
                out[side + ":" + k] = (label + " " + side, timers[k])
    return out


def shown_hp(fraction):
    return max(1, math.floor(100 * fraction + .5)) if fraction > 0 else 0


def visible_slots(view):
    slots = {}
    own = view["own"]
    for i, index in enumerate(own["active"][:2]):
        if not 0 <= index < len(own["mons"]):
            continue
        mon = own["mons"][index]
        status = mon["status"]
        slots["p1" + "ab"[i]] = {
            "species": mon["species"], "hp": shown_hp(mon["hp"] / max(1, mon["max_hp"])),
            "status": OWN_STATUS[status] if 0 <= status < len(OWN_STATUS) else "",
            "boosts": mon["boosts"],
        }
    for i, mon in enumerate(view["opponent"]["active"][:2]):
        if mon and mon.get("species"):
            slots["p2" + "ab"[i]] = {
                "species": mon["species"], "hp": shown_hp(mon["hp_fraction"]),
                "status": mon.get("status") or "", "boosts": mon["boosts"],
            }
    return slots


def delta_log(before, after, events=()):
    old, new = visible_slots(before), visible_slots(after)
    entries = []
    def add(text, kind="effect"):
        entries.append({"text":text, "kind":kind})
    def label(slot, mon):
        return mon["species"] + (" (rival)" if slot.startswith("p2") else "")
    fainted = set()
    for event in events:
        slot = event["slot"]
        mon = old.get(slot)
        if not mon:
            continue
        name = label(slot, mon)
        if event["kind"] == "move":
            add(name + " usó " + event["move"] + ".", "move")
        elif event["kind"] == "faint" and slot in new and new[slot]["hp"] == 0:
            fainted.add(slot)
    for slot, mon in new.items():
        prev = old.get(slot)
        name = label(slot, mon)
        if not prev or prev["species"] != mon["species"]:
            base = re.sub(r"-Mega(?:-[XYZ])?$", "", mon["species"], flags=re.I)
            if prev and base != mon["species"] and base == prev["species"]:
                add(label(slot, prev) + " megaevolucionó a " + mon["species"] + ".")
            else:
                add(name + " apareció en el campo.", "switch")
            # Form changes can alter max HP; do not claim damage from a ratio alone.
            continue
        a,b = prev["hp"],mon["hp"]
        if a != b:
            add(f"{name}: {a}% → {b}% PS.", "damage" if b<a else "heal")
        if b == 0 and (a > 0 or slot in fainted):
            add(name + " se debilitó.", "faint")
        if mon["status"] != prev["status"]:
            status = mon["status"]
            if status in STATUS:
                add(name + ": " + STATUS[status] + ".")
            elif prev["status"] in STATUS and status in ("", "none"):
                add(name + " se recuperó de " + STATUS[prev["status"]] + ".")
        for stat,x,y in zip(STAT_NAMES, prev["boosts"], mon["boosts"]):
            if x != y:
                add(f"{name}: {stat} {x:+d} → {y:+d}.")
    previous, current = effects(before), effects(after)
    for k,(name,_) in previous.items():
        if k not in current or current[k][0] != name:
            add(name + " terminó.")
    for k,(name,count) in current.items():
        if k not in previous or previous[k][0] != name:
            add(name + " comenzó." + (f" ({count} turnos)" if count else ""))
    return entries


def initial_log(view):
    lines = [{"frame":0,"kind":"switch","text":m["species"] + (" (rival)" if slot.startswith("p2") else "") + " salió al campo."}
             for slot,m in visible_slots(view).items()]
    return tuple(lines)


def resolution_log(before, timeline, final, events):
    frames = timeline or (dict(final, events=events),)
    result = [] if timeline else [{"frame":0,"kind":"effect","text":"Resultado de la resolución (sin traza intermedia)."}]
    for i, frame in enumerate(frames):
        result.extend(dict(entry, frame=i) for entry in delta_log(before, frame, frame.get("events", ())))
        before = frame
    return tuple(result)
