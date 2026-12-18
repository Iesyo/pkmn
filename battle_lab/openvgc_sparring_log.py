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
                "aurora_veil":"Aurora Veil", "safeguard":"Safeguard",
                "mist":"Mist", "lucky_chant":"Lucky Chant", "sea_of_fire":"Sea of Fire",
                "swamp":"Swamp", "rainbow":"Rainbow",
                "wide_guard":"Wide Guard", "quick_guard":"Quick Guard", "crafty_shield":"Crafty Shield",
                "mat_block":"Mat Block"}
POSITION_EFFECTS = {f"{key}_{slot}": f"{label} · posición {slot.upper()}"
                    for key, label in (("wish","Wish"),("healing_wish","Healing Wish"),
                                       ("future_sight","Future Sight"),("doom_desire","Doom Desire"))
                    for slot in ("a","b")}
GUARDS = {"wide_guard", "quick_guard", "crafty_shield", "mat_block"}
HAZARDS = {"spikes":"Spikes", "toxic_spikes":"Toxic Spikes", "stealth_rock":"Stealth Rock",
           "sticky_web":"Sticky Web", "steelsurge":"Steelsurge"}
FIELD_EFFECTS = {"trick_room":"Trick Room", "gravity":"Gravity", "magic_room":"Magic Room",
                 "wonder_room":"Wonder Room", "fairy_lock":"Fairy Lock", "mud_sport":"Mud Sport", "water_sport":"Water Sport"}
WEATHER = {"Sun":"Sol", "Rain":"Lluvia", "Sand":"Tormenta de arena", "Snow":"Nieve",
           "Hail":"Granizo", "DesolateLand":"Desolate Land", "PrimordialSea":"Primordial Sea",
           "DeltaStream":"Delta Stream"}


def side_timers(state, side, *, during_turn=False):
    """Public timers/layers; guards are turn-scoped, not next-turn timers.

    Native flags remain set until the next resolve_turn. Keep them in action
    frames or during an actual interrupted turn, not at the next decision.
    Older traces cannot distinguish forced replacements; retain their flags
    conservatively until the engine resolves the replacement.
    """
    pending = state.get("pending")
    active_guards = during_turn or (pending == "forced" and state.get("turn_paused", True))
    return {k: (0 if k in GUARDS and not active_guards else state["sides"][side]["conds"][k])
            for k in (*SIDE_EFFECTS, *HAZARDS, *POSITION_EFFECTS) if k in state["sides"][side]["conds"]}


def effects(view):
    field = view["field"]
    out = {}
    for key, label, count in (("weather", "", "weather_turns"), ("terrain", " Terrain", "terrain_turns")):
        name = field.get(key)
        if name and name not in ("None", "Clear"):
            out[key] = (WEATHER.get(name, name) + label if key == "weather" else name + label, field.get(count))
    for key, name in FIELD_EFFECTS.items():
        if field.get(key, 0):
            out[key] = (name, field[key])
    for side, timers in (("propio", view["own"].get("conds", {})), ("rival", view.get("opponent_conds", {}))):
        for k, label in {**SIDE_EFFECTS, **HAZARDS, **POSITION_EFFECTS}.items():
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
            "boosts": mon["boosts"], "item":mon.get("item"), "ability":mon.get("ability"),
            "effects": own.get("active_effects", [])[i] if i < len(own.get("active_effects", [])) else None,
        }
    for i, mon in enumerate(view["opponent"]["active"][:2]):
        if mon and mon.get("species"):
            slots["p2" + "ab"[i]] = {
                "species": mon["species"], "hp": shown_hp(mon["hp_fraction"]),
                "status": mon.get("status") or "", "boosts": mon["boosts"], "effects": mon.get("effects"),
                "item": mon.get("item"), "ability": mon.get("ability"),
            }
    return slots


IMMUNITY_CAUSES = frozenset({
    "Flash Fire", "Soundproof", "Telepathy", "Volt Absorb", "Water Absorb",
    "Dry Skin", "Sap Sipper", "Well-Baked Body", "Wind Rider", "Motor Drive",
    "Earth Eater", "Bulletproof", "Lightning Rod", "Storm Drain",
    "Good as Gold", "Prankster (Dark)", "Wonder Guard", "Oblivious",
})


CANT_CAUSES = {
    "Recharge":"recarga", "Freeze":"congelación", "Sleep":"sueño",
    "Truant":"Truant", "Throat Chop":"Throat Chop", "Confusion":"confusión",
    "Attract":"Attract", "Paralysis":"parálisis", "Disable":"Disable",
    "Taunt":"Taunt", "Imprison":"Imprison", "Heal Block":"Heal Block",
    "Gravity":"Gravity", "Move restricted":"restricción del movimiento",
}


def project_details(raw, actor_map, before):
    """Strip private IDs and raw rival HP, bind to pre-action visible identities."""
    slots = visible_slots(before)
    result = []
    for actor, target, move, kind, percent, amount, crit in raw:
        source, dest = actor_map.get(actor), actor_map.get(target)
        # The Rust trace uses a dedicated source sentinel for a delayed attack
        # resolving from a bench caster. Never resolve a hidden party index.
        delayed = actor == 255 and move in ("Future Sight", "Doom Desire") and kind != "flinch"
        if (actor == 255 and not delayed) or dest not in slots or (not delayed and source not in slots):
            continue
        cause = None
        if kind.startswith("immune:"):
            cause = kind.removeprefix("immune:")
            if cause not in IMMUNITY_CAUSES:
                continue
            kind = "immune"
        if kind.startswith("cant:"):
            cause = kind.removeprefix("cant:")
            if cause not in CANT_CAUSES:
                continue
            kind = "cant"
        if kind in ("flinch","cant"):
            # A prevented action is public; the unexecuted selected move is not.
            if delayed or source != dest:
                continue
            move = ""
            percent, amount, crit = 0., 0, False
        elif not move or kind not in ("hit","miss","blocked","immune","substitute"):
            continue
        if not math.isfinite(percent) or not 0 <= percent <= 100 or amount < 0:
            continue
        result.append({
            "slot":"" if delayed else source,"target":dest,
            "actor_species":"" if delayed else slots[source]["species"],
            **({"delayed":True} if delayed else {}),
            "target_species":slots[dest]["species"],"move":move,"kind":kind,
            "percent":round(percent,1) if kind == "hit" else None,
            "amount":int(amount) if kind == "hit" and dest.startswith("p1") else None,
            "critical":bool(crit) if kind in ("hit","substitute") else False,
            **({"cause": cause} if cause else {}),
        })
    return result


def detail_label(event):
    kind = event["kind"]
    if kind == "hit":
        percent = event["percent"]
        damage = f"{percent:g}%"
        amount = event.get("amount")
        return "−" + damage + (f" ({amount} PS)" if amount is not None else "")
    if kind == "immune" and event.get("cause") in IMMUNITY_CAUSES:
        return "Sin efecto · " + event["cause"]
    return {"miss":"Falló (precisión)", "blocked":"Bloqueado por protección",
            "immune":"Sin efecto", "substitute":"Golpe al sustituto"}[kind]


def delta_log(before, after, events=(), details=()):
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
    detailed_damage = {}
    for detail in details:
        source, dest = detail["slot"], detail["target"]
        actor = detail["actor_species"] + (" (rival)" if source.startswith("p2") else "")
        target = detail["target_species"] + (" (rival)" if dest.startswith("p2") else "")
        kind = detail["kind"]
        if kind == "flinch":
            add(actor + " retrocedió (FLINCH) y no pudo actuar.", "flinch")
            continue
        if kind == "cant":
            add(actor + " no pudo actuar: " + CANT_CAUSES.get(detail.get("cause"), "restricción confirmada") + ".", "cant")
            continue
        prefix = detail["move"] + " (diferido)" if detail.get("delayed") else f"{actor} · {detail['move']}"
        add(f"{prefix} → {target}: {detail_label(detail)}."
            + (" ¡Golpe crítico!" if detail["critical"] else ""),
            "critical" if detail["critical"] else "damage" if kind=="hit" else kind)
        if kind == "hit":
            detailed_damage[dest] = detailed_damage.get(dest, 0) + detail["percent"]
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
            # A snapshot difference is net HP, not necessarily damage from a
            # single move (berries, recoil, weather and contact can intervene).
            delta = b-a
            recorded = detailed_damage.get(slot)
            # Skip redundant rounded net changes when direct damage accounts for
            # the visible HP loss; preserve a separate balance if it differs.
            if recorded is None or abs(delta + recorded) > 1.1:
                qualifier = "Saldo de PS" if recorded is not None else "Cambio de PS"
                add(f"{name}: {qualifier} {delta:+d}% ({a}% → {b}%).", "hp" if recorded is not None else "damage" if b<a else "heal")
        if b == 0 and (a > 0 or slot in fainted):
            add(name + " se debilitó.", "faint")
        if mon["status"] != prev["status"]:
            status = mon["status"]
            if status in STATUS:
                add(name + ": " + STATUS[status] + ".")
            elif prev["status"] in STATUS and status in ("", "none"):
                add(name + " se recuperó de " + STATUS[prev["status"]] + ".")
        # Only compare two confirmed values. Old archives or closed sheets
        # cannot be interpreted as missing/consumed items.
        old_item, new_item = prev.get("item"), mon.get("item")
        if old_item is not None and new_item is not None and old_item != new_item:
            add(f"{name}: objeto " + (new_item if new_item else f"{old_item} retirado") + ".")
        if prev.get("ability") and mon.get("ability") and prev["ability"] != mon["ability"]:
            add(f"{name}: habilidad {mon['ability']}.")
        if prev["effects"] is not None and mon["effects"] is not None:
            old_effects = {e["id"]: e for e in prev["effects"]}
            new_effects = {e["id"]: e for e in mon["effects"]}
            for key, e in old_effects.items():
                if key not in new_effects:
                    add(f"{name}: {e['name']} terminó.")
            for key, e in new_effects.items():
                value = e.get("count")
                if key not in old_effects:
                    add(f"{name}: {e['name']} comenzó." + (f" ({value})" if value is not None else ""))
                elif old_effects[key].get("count") != value and value is not None:
                    add(f"{name}: {e['name']} · {value}.")
        for stat,x,y in zip(STAT_NAMES, prev["boosts"], mon["boosts"]):
            if x != y:
                add(f"{name}: {stat} {x:+d} → {y:+d}.")
    previous, current = effects(before), effects(after)
    for k,(name,_) in previous.items():
        if k not in current or current[k][0] != name:
            add(name + " terminó.")
    for k,(name,count) in current.items():
        if k not in previous or previous[k][0] != name:
            key = k.split(":")[-1]
            hazard = key in HAZARDS
            suffix = (f" ({int(count)} capa"+("s" if count!=1 else "")+")" if hazard
                      else " (este turno)" if key in GUARDS else " (pendiente)" if key.startswith("healing_wish_") else f" ({count} turnos)" if count else "")
            add(name + " comenzó." + suffix)
        elif k.split(":")[-1] in HAZARDS and previous[k][1] != count:
            add(name + f": {int(count)} capas.")
    return entries


def initial_log(view):
    lines = [{"frame":0,"kind":"switch","text":m["species"] + (" (rival)" if slot.startswith("p2") else "") + " salió al campo."}
             for slot,m in visible_slots(view).items()]
    return tuple(lines)


def resolution_log(before, timeline, final, events):
    frames = timeline or (dict(final, events=events),)
    result = [] if timeline else [{"frame":0,"kind":"effect","text":"Resultado de la resolución (sin traza intermedia)."}]
    for i, frame in enumerate(frames):
        result.extend(dict(entry, frame=i) for entry in delta_log(before, frame, frame.get("events", ()), frame.get("details", ())))
        before = frame
    return tuple(result)
