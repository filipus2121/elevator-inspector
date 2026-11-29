// ============================================================================
// МОДЕЛЬ ЛИФТА BLT-NS — честная физика движения, двери, цепь безопасности,
// режимы станции (нормальная работа / ревизия / шит управления / без питания).
// Модель ничего не рисует: это чистый "лифт в коробке", который можно тестировать.
// ============================================================================
import { ELEVATOR } from "./config.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const approach = (v, target, maxDelta) =>
  v < target ? Math.min(v + maxDelta, target) : Math.max(v - maxDelta, target);

export class ElevatorSim {
  constructor(cfg = ELEVATOR) {
    this.cfg = cfg;
    this.time = 0;

    // --- Непрерывное положение кабины: 0 = пол кабины вровень с 1-м этажом
    this.carPosM = 0;
    this.carVelMps = 0;
    this.lastDirection = 1;
    this.targetFloor = null;
    this.targetIsRescue = false;
    this.targetUseTopLeveling = false; // фиксируется один раз при выборе задания на верхний этаж

    // --- Долгое выравнивание на верхнем этаже (особенность этого лифта)
    this.levelingFloor = null;
    this.levelingRemainingS = 0;
    this.levelingDurationS = 0;
    this.levelingStartPosM = 0;

    // --- Двери кабины (0 = закрыты, 1 = полностью открыты)
    this.door = 0;
    this.doorState = "closed"; // closed | opening | open | closing
    this.doorTimerS = 0;
    this.doorManualHold = false; // двери раздвинуты руками — автоматом не закрываются
    this.doorManualMotion = false; // текущее движение дверей — ручное (работает без питания)

    // --- Дверь шахты, открытая треугольным ключом (только одна за раз)
    this.manualLandingFloor = null;
    this.manualLandingOpening = 0;
    this.manualLandingTarget = 0;

    // --- Вызовы и приказы
    this.carCalls = new Set();
    this.hallCalls = new Set(); // ключи "этаж:up" / "этаж:down"

    // --- Станция управления и защита
    this.powerOn = true;
    this.roofInspection = false; // переключатель РЕВИЗИЯ на крыше кабины
    this.cabinetService = false; // сервисный режим из шкафа управления
    this.roofStop = false;       // кнопка СТОП на крыше
    this.pitStop = false;        // кнопка СТОП в приямке

    // --- Сервисная панель на ключе внизу поста приказа [данные владельца]
    this.attendantMode = false;  // «Лифтёр»: вызовы только регистрируются, едем по приказам, двери сами не закрываются
    this.specialLoadMode = false; // «Специальная загрузка»: вызовы с этажей не принимаются, двери стоят дольше
    this.doorHoldMode = false;   // «Удержание дверей»: открытые двери не закрываются автоматически
    this.fanOn = false;          // «Вентилятор» в кабине
    this.spareSwitchOn = false;  // «Запасной»: пока ни к чему не подключён

    // --- Удерживаемые кнопки ревизии (их ставит интерфейс)
    this.roofUpHeld = false; this.roofDownHeld = false;
    this.cabinetUpHeld = false; this.cabinetDownHeld = false;

    // --- Счётчики «паспорта лифта»
    this.starts = 0;
    this.distanceM = 0;
    this.emergencyStops = 0;

    // --- Нагрузка и пассажиры (v0.3)
    this.loadKg = 0;            // текущий вес в кабине, кг
    this.passengers = [];       // {id, weightKg, destFloor}
    this._paxSeq = 0;
    this.overload = false;      // перегруз: двери не закроются, кабина не поедет
    this.maxLoadKg = 0;

    // --- Дверной реверс по препятствию (фотоэлемент/кромка)
    this.doorObstruction = false; // препятствие в проёме (ставит интерфейс)
    this.doorReversals = 0;

    // --- Замеры инспектора (паспорт лифта)
    this.lastDoorOpenS = null;    // время полного открытия дверей, с
    this.lastDoorCloseS = null;   // время полного закрытия дверей, с
    this.lastLevelingS = null;    // длительность последнего выравнивания, с
    this.passengersCarried = 0;   // сколько пассажиров довезено до этажа
    this.overloadEvents = 0;      // сколько раз был перегруз
    this._doorCycleStartS = null; // начало текущего цикла дверей (для замеров)
    this._doorCyclePhase = null;  // "opening" | "closing"

    // --- Лаборатория безопасности (v0.4): ОС, ловители, концевые, контакт ДК
    this.governorDisabled = false;  // ОС отключён (лаборатория)
    this.catchersDisabled = false;  // ловители отключены (лаборатория)
    this.limitsDisabled = false;    // концевые выключатели отключены (лаборатория)
    this.doorContactFault = false;  // контакт дверей кабины разомкнут (неисправность)
    this.ropeBroken = false;        // обрыв каната (лаборатория)
    this.governorTripped = false;   // ОС сработал
    this.catchersEngaged = false;   // ловители сидят на направляющих
    this.crashed = false;           // кабина села на буфера приямка
    this.governorTrips = 0;         // сколько раз срабатывал ОС
    this.ropeBreaks = 0;            // сколько раз рвался канат
    this.faults = [];               // журнал ошибок станции {t, code, text}
    this.faultCount = 0;

    // --- Режимы станции и ручная эвакуация (v0.5) ---
    this.fireMode = false;          // Пожарный возврат (ПОЖ): сброс вызовов, срочный спуск на 1-й, двери открыты
    this.independentMode = false;   // Независимый режим (НЕЗ): только приказы из кабины
    this.manualBrakeRelease = false; // Ручное растормаживание (при отсутствии питания): движение от перевеса
    this.carAccelMps2 = 0;          // текущее ускорение кабины, м/с²
    this.motorCurrentA = 0;         // расчётный ток двигателя лебёдки, А
    this.fireTrips = 0;
    this.manualEvacuations = 0;

    this.events = [];
    this._lowLimitLogged = false;
    this._highLimitLogged = false;
    this._knock1Armed = false;
    this.log(`Шкаф ${cfg.controllerType ?? cfg.model} включён. Самотестирование OK, кабина на этаже ${cfg.firstFloor}.`);
  }

  // ---------- Геометрия шахты ----------
  get minFloor() { return this.cfg.firstFloor; }
  get maxFloor() { return this.cfg.firstFloor + this.cfg.floors - 1; }
  get topPosM() { return (this.cfg.floors - 1) * this.cfg.floorHeightM; }
  floorPosM(floor) { return (floor - this.cfg.firstFloor) * this.cfg.floorHeightM; }
  validFloor(f) { return Number.isInteger(f) && f >= this.minFloor && f <= this.maxFloor; }
  nearestFloor() {
    const idx = clamp(Math.round(this.carPosM / this.cfg.floorHeightM), 0, this.cfg.floors - 1);
    return this.cfg.firstFloor + idx;
  }
  displayFloor() { return this.nearestFloor(); }
  /** Этаж, в зоне которого можно открывать двери (иначе null). */
  doorZoneFloor() {
    const f = this.nearestFloor();
    return Math.abs(this.carPosM - this.floorPosM(f)) <= 0.25 ? f : null;
  }
  atFloorExact(floor = this.nearestFloor()) {
    return Math.abs(this.carPosM - this.floorPosM(floor)) <= 0.03;
  }
  get stopped() { return Math.abs(this.carVelMps) < 0.001; }

  // ---------- Журнал ----------
  log(text, kind = "info") {
    this.events.push({ t: this.time, text, kind });
    if (this.events.length > 250) this.events.shift();
  }

  // ---------- Режимы и цепь безопасности ----------
  effectiveMode() {
    if (!this.powerOn) return "off";
    if (this.roofInspection || this.cabinetService) return "inspection";
    if (this.fireMode) return "fire";
    return "normal";
  }
  /** Что именно размыкает цепь безопасности (без учёта дверей кабины на стоянке). */
  safetyReasons() {
    const r = [];
    if (this.manualLandingFloor !== null && this.manualLandingOpening > 0.03)
      r.push(`замок ДШ этажа ${this.manualLandingFloor} открыт (треугольник)`);
    if (this.roofStop) r.push("СТОП на крыше кабины нажат");
    if (this.pitStop) r.push("СТОП в приямке нажат");
    if (this.doorContactFault) r.push("контакт дверей кабины разомкнут");
    if (this.governorTripped) r.push("ограничитель скорости сработал");
    if (this.catchersEngaged) r.push("ловители сидят на направляющих");
    if (this.ropeBroken) r.push("канат оборван");
    if (this.crashed) r.push("кабина на буфере приямка");
    return r;
  }
  get safetyOk() { return this.safetyReasons().length === 0; }
  get doorsFullyClosed() { return this.door <= 0.001 && this.doorState === "closed"; }
  canRunNormal() {
    // Перегруженная кабина не поедет: станция запрещает пуск до снятия веса.
    if (this.ropeBroken || this.catchersEngaged || this.crashed) return false;
    return this.powerOn && this.effectiveMode() === "normal" && this.safetyOk && this.doorsFullyClosed && !this.overload;
  }
  /** Разгон с учётом нагрузки: чем тяжелее кабина, тем мягче разгон. */
  effectiveAcceleration() {
    const f = this.cfg.loadAccelerationFactor ?? 0;
    const k = clamp(this.loadKg / ((this.cfg.ratedLoadKg ?? 1000) * 1.5), 0, 1);
    return this.cfg.accelerationMps2 * (1 - f * k);
  }
  canRunInspection() {
    if (this.ropeBroken || this.catchersEngaged || this.crashed) return false;
    return this.powerOn && this.effectiveMode() === "inspection" && !this.roofStop && !this.pitStop && !this.doorContactFault;
  }

  // ---------- Вызовы / приказы ----------
  registerCarCall(floor) {
    if (!this.validFloor(floor) || !this.powerOn) return false;
    if (this._servingFloorNow(floor)) return true;
    this.carCalls.add(floor);
    this.log(`Приказ: этаж ${floor}.`);
    return true;
  }
  registerHallCall(floor, dir) {
    if (!this.validFloor(floor) || !this.powerOn) return false;
    if (dir === "up" && floor === this.maxFloor) return false;
    if (dir === "down" && floor === this.minFloor) return false;
    if (this.specialLoadMode || this.independentMode) {
      this.log(`Вызов с этажа ${floor} не принят: включён режим ${this.independentMode ? "«Независимый»" : "«Специальная загрузка»"}.`, "warn");
      return false;
    }
    if (this._servingFloorNow(floor)) return true;
    this.hallCalls.add(`${floor}:${dir}`);
    this.log(`Вызов: этаж ${floor} ${dir === "up" ? "▲" : "▼"}${this.attendantMode ? " (зарегистрирован, лифтёр решит сам)" : ""}.`);
    return true;
  }
  effectiveDoorDwellS() {
    return this.specialLoadMode ? (this.cfg.specialLoadDoorDwellS ?? this.cfg.doorDwellTimeS) : this.cfg.doorDwellTimeS;
  }
  _servingFloorNow(floor) {
    if (this.stopped && this.atFloorExact(floor) && (this.doorState === "open" || this.doorState === "opening")) {
      this.doorTimerS = Math.max(this.doorTimerS, this.effectiveDoorDwellS()); // продлеваем стоянку
      return true;
    }
    return false;
  }
  requestedFloors() {
    const s = new Set(this.carCalls);
    for (const k of this.hallCalls) s.add(Number(k.split(":")[0]));
    return [...s];
  }
  /** Что станция реально обслужит автоматически с учётом «Лифтёра» и «Спецзагрузки». */
  dispatchableFloors() {
    if (this.fireMode) return [this.cfg.mainLandingFloor ?? this.minFloor];
    if (this.attendantMode || this.specialLoadMode || this.independentMode) return [...this.carCalls];
    return this.requestedFloors();
  }
  clearFloorRequests(floor) {
    this.carCalls.delete(floor);
    this.hallCalls.delete(`${floor}:up`);
    this.hallCalls.delete(`${floor}:down`);
  }

  // ---------- Пассажиры и нагрузка (v0.3) ----------
  /** Посадить пассажира/груз: только при открытых дверях на этаже. */
  boardPassenger(weightKg = this.cfg.averagePassengerKg ?? 75, destFloor = null) {
    const f = this.doorZoneFloor();
    if (f === null || this.door <= 0.5 || !this.stopped) return false;
    if (!Number.isFinite(weightKg) || weightKg <= 0) return false;
    if (destFloor !== null && (!this.validFloor(destFloor) || destFloor === f)) return false;
    const p = { id: ++this._paxSeq, weightKg, destFloor };
    this.passengers.push(p);
    this.loadKg += weightKg;
    this.maxLoadKg = Math.max(this.maxLoadKg, this.loadKg);
    this._updateOverload();
    this.log(`В кабину зашло ${weightKg} кг${destFloor !== null ? `, приказ: этаж ${destFloor}` : ""}. Нагрузка: ${this.loadKg} кг.`);
    if (destFloor !== null) this.registerCarCall(destFloor);
    return true;
  }
  /** Высадка всех, чей этаж назначения открыт. Вызывается при полном открытии дверей. */
  alightPassengers(floor) {
    const leaving = this.passengers.filter(p => p.destFloor === floor);
    if (leaving.length === 0) return 0;
    this.passengers = this.passengers.filter(p => p.destFloor !== floor);
    const kg = leaving.reduce((s, p) => s + p.weightKg, 0);
    this.loadKg = Math.max(0, this.loadKg - kg);
    this.passengersCarried += leaving.length;
    this.log(`Вышло пассажиров: ${leaving.length} (${kg} кг). Нагрузка: ${this.loadKg} кг.`);
    this._updateOverload();
    return leaving.length;
  }
  _updateOverload() {
    const was = this.overload;
    this.overload = this.loadKg > (this.cfg.ratedLoadKg ?? 1000);
    if (this.overload && !was) {
      this.overloadEvents++;
      this.log(`⚠ ПЕРЕГРУЗ: в кабине ${this.loadKg} кг при номинале ${this.cfg.ratedLoadKg} кг. Двери не закроются, кабина не поедет, пока не выйдет лишний вес.`, "alarm");
    } else if (!this.overload && was) {
      this.log(`Перегруз снят: нагрузка ${this.loadKg} кг — в пределах номинала.`);
    }
  }
  /** Препятствие в проёме дверей (фотоэлемент/кромка). Ставит интерфейс. */
  setDoorObstruction(on) {
    if (this.doorObstruction === on) return;
    this.doorObstruction = on;
    this.log(on ? "Препятствие в проёме дверей: фотоэлемент/кромка перекрыты." : "Проём дверей свободен: препятствие убрано.");
  }

  // ---------- Двери кабины ----------
  doorOpenCommand(manual = false) {
    if (!this.stopped || this.doorZoneFloor() === null) return false;
    if (!manual && !this.powerOn) return false;
    if (this.doorState === "open" || this.doorState === "opening") {
      this.doorTimerS = Math.max(this.doorTimerS, this.effectiveDoorDwellS());
      return true;
    }
    const wasClosed = this.doorState === "closed";
    this.doorState = "opening";
    this.doorManualMotion = manual;
    this.doorManualHold = manual;
    if (wasClosed) {
      this._doorCycleStartS = this.time;
      this._doorCyclePhase = "opening";
      this.log(`Этаж ${this.doorZoneFloor()}. Двери открываются.`, manual ? "info" : "ding");
    }
    return true;
  }
  doorCloseCommand(manual = false) {
    if (this.doorState !== "open" && this.doorState !== "opening") return false;
    if (!manual && !this.powerOn) return false;
    if (this.overload) return false; // перегруз: станция не даст дверям закрыться
    this.doorState = "closing";
    this.doorManualMotion = manual;
    this.doorManualHold = false;
    this._doorCycleStartS = this.time;
    this._doorCyclePhase = "closing";
    this.log("Двери закрываются.");
    return true;
  }

  // ---------- Дверь шахты треугольником ----------
  openManualLandingDoor(floor) {
    if (!this.validFloor(floor)) return false;
    if (this.manualLandingFloor !== null && this.manualLandingFloor !== floor) return false;
    this.manualLandingFloor = floor;
    this.manualLandingTarget = 1;
    this.log(`🔓 ДШ этажа ${floor} разблокирована треугольным ключом. Цепь безопасности разомкнута.`, "warn");
    return true;
  }
  closeManualLandingDoor() {
    if (this.manualLandingFloor === null) return;
    this.manualLandingTarget = 0;
    this.log(`ДШ этажа ${this.manualLandingFloor} отпущена — доводчик закрывает дверь.`);
  }
  landingDoorOpeningAt(floor) {
    let o = 0;
    if (this.manualLandingFloor === floor) o = this.manualLandingOpening;
    if (this.doorZoneFloor() === floor) o = Math.max(o, this.door); // отводка тянет ДШ за кабиной
    return o;
  }

  // ---------- Переключатели станции ----------
  _tripEmergency(why) {
    if (!this.stopped) {
      this.emergencyStops++;
      this.log(`⚠ Аварийная остановка: ${why}. Тормоз наложен.`, "alarm");
    }
    this.targetFloor = null;
    this.targetIsRescue = false;
    this.targetUseTopLeveling = false;
    this.levelingFloor = null;
    this.levelingRemainingS = 0;
  }
  setPower(on) {
    if (this.powerOn === on) return;
    this.powerOn = on;
    if (!on) { this._tripEmergency("отключено питание"); this.log("⛔ Главный выключатель: питание станции снято.", "alarm"); }
    else this.log("Питание станции подано. Самотестирование OK.");
  }
  setRoofInspection(on) {
    if (this.roofInspection === on) return;
    this.roofInspection = on;
    if (on) { this._tripEmergency("перевод в ревизию"); this.log("Пост ревизии: режим РЕВИЗИЯ. Вызовы и приказы игнорируются."); }
    else this.log("Пост ревизии: возвращено в НОРМАЛЬНУЮ работу.");
  }
  setCabinetService(on) {
    if (this.cabinetService === on) return;
    this.cabinetService = on;
    if (on) { this._tripEmergency("сервисный режим шкафа"); this.log("Шкаф управления: сервисный режим, управление с панели шкафа."); }
    else this.log("Шкаф управления: возврат в нормальную работу.");
  }
  setRoofStop(on) {
    if (this.roofStop === on) return;
    this.roofStop = on;
    if (on) this._tripEmergency("СТОП на крыше");
    this.log(on ? "СТОП на крыше НАЖАТ — привод заблокирован." : "СТОП на крыше отжата.", on ? "warn" : "info");
  }
  setPitStop(on) {
    if (this.pitStop === on) return;
    this.pitStop = on;
    if (on) this._tripEmergency("СТОП приямка");
    this.log(on ? "СТОП в приямке НАЖАТ — привод заблокирован." : "СТОП в приямке отжата.", on ? "warn" : "info");
  }

  // ---------- Лаборатория безопасности (v0.4) ----------
  /** Записать ошибку в журнал станции. Коды — условные, для тренажёра. */
  recordFault(code, text) {
    this.faultCount++;
    this.faults.push({ t: this.time, code, text });
    if (this.faults.length > 60) this.faults.shift();
    this.log(`⚠ Ошибка станции [${code}]: ${text}`, "alarm");
  }
  clearFaults() {
    const n = this.faults.length;
    this.faults = [];
    this.log(`Журнал ошибок сброшен (${n} записей). Станция в норме.`);
  }
  setGovernorDisabled(on) {
    if (this.governorDisabled === on) return;
    this.governorDisabled = on;
    this.log(on ? "🧪 Лаборатория: ограничитель скорости ОТКЛЮЧЁН. При обрыве каната ОС не сработает!" : "🧪 Лаборатория: ограничитель скорости включён.", on ? "warn" : "info");
  }
  setCatchersDisabled(on) {
    if (this.catchersDisabled === on) return;
    this.catchersDisabled = on;
    this.log(on ? "🧪 Лаборатория: ловители ОТКЛЮЧЕНЫ. Даже сработавший ОС не остановит кабину!" : "🧪 Лаборатория: ловители включены.", on ? "warn" : "info");
  }
  setLimitsDisabled(on) {
    if (this.limitsDisabled === on) return;
    this.limitsDisabled = on;
    this.log(on ? "🧪 Лаборатория: концевые выключатели ОТКЛЮЧЕНЫ. В ревизии кабина дойдёт до буфера!" : "🧪 Лаборатория: концевые выключатели включены.", on ? "warn" : "info");
  }
  setDoorContactFault(on) {
    if (this.doorContactFault === on) return;
    this.doorContactFault = on;
    if (on) { this._tripEmergency("контакт дверей кабины разомкнут"); this.recordFault("ДК", "контакт дверей кабины разомкнут — станция не даст пуск"); }
    else this.log("Контакт дверей кабины восстановлен.");
  }
  /** Обрыв каната: кабина уходит в свободное падение, дальше — ОС и ловители. */
  simulateRopeBreak() {
    if (this.ropeBroken) return;
    this.ropeBroken = true;
    this.ropeBreaks++;
    this._tripEmergency("обрыв каната");
    this.recordFault("КАН", "обрыв подвесочных канатов");
    this.log("💥 ОБРЫВ КАНАТА! Кабина в свободном падении — смотри, как сработают ОС и ловители.", "alarm");
  }
  /** Снять ловители и взвести ОС (делается из приямка после остановки). */
  resetCatchers() {
    if (!this.catchersEngaged && !this.governorTripped) return false;
    if (!this.stopped) return false;
    this.catchersEngaged = false;
    this.governorTripped = false;
    this.log("Ловители сняты с направляющих, ОС взведён. Кабина снова на подвеске — но канат всё ещё оборван, нужен ремонт.");
    return true;
  }
  /** Заменить канат (ремонт после обрыва/падения на буфер). */
  repairRope() {
    if (!this.ropeBroken) return false;
    this.ropeBroken = false;
    this.catchersEngaged = false;
    this.governorTripped = false;
    this.crashed = false;
    this.carVelMps = 0;
    // После ремонта кабину поднимают ревизией на первый этаж
    this.carPosM = 0;
    this.log("Канат заменён, кабина поднята ревизией на 1-й этаж. Лифт возвращён в строй.");
    return true;
  }
  _tickRopeBreak(dt) {
    const g = this.cfg.gravityMps2 ?? 9.81;
    const trip = this.cfg.governorTripSpeedMps ?? 1.15;
    const catcherDecel = this.cfg.catcherDecelMps2 ?? 2.0;
    const bufferFloor = this.cfg.bufferFloorM ?? -0.30;
    if (this.catchersEngaged) {
      // Ловители тормозят кабину на направляющих
      this.carVelMps = approach(this.carVelMps, 0, catcherDecel * dt);
      this.carPosM += this.carVelMps * dt;
      if (this.carPosM < bufferFloor) this.carPosM = bufferFloor;
      if (this.stopped && !this._catcherStopLogged) {
        this._catcherStopLogged = true;
        this.log(`Ловители остановили кабину на высоте ${this.carPosM.toFixed(2)} м. Спускайся в приямок и снимай их.`, "governor");
      }
      return;
    }
    this._catcherStopLogged = false;
    // Свободное падение вниз
    this.carVelMps -= g * dt;
    this.carPosM += this.carVelMps * dt;
    if (!this.governorTripped && !this.governorDisabled && Math.abs(this.carVelMps) >= trip) {
      this.governorTripped = true;
      this.governorTrips++;
      this.recordFault("ОС", `ограничитель скорости сработал на ${Math.abs(this.carVelMps).toFixed(2)} м/с`);
      this.log(`🛑 ОГРАНИЧИТЕЛЬ СКОРОСТИ СРАБОТАЛ на ${Math.abs(this.carVelMps).toFixed(2)} м/с! Ловители вцепляются в направляющие…`, "governor");
      if (!this.catchersDisabled) {
        this.catchersEngaged = true;
        this.log("Ловители сели на направляющие — кабина тормозится.", "governor");
      } else {
        this.log("⚠ Ловители ОТКЛЮЧЕНЫ лабораторией — кабину ничто не остановит!", "alarm");
      }
    }
    if (this.carPosM <= bufferFloor) {
      this.carPosM = bufferFloor;
      if (!this.crashed) {
        this.crashed = true;
        this.carVelMps = 0;
        this.recordFault("БУФ", "кабина села на буфера приямка");
        this.log("💥 БАМ! Кабина села на буфера приямка. В реальном мире — серьёзная авария. Здесь — только игра.", "crash");
      }
      this.carVelMps = 0;
    }
  }

  // ---------- Сервисная панель кабины (на ключе) ----------
  setAttendant(on) {
    if (this.attendantMode === on) return;
    this.attendantMode = on;
    this.log(on
      ? "Сервисная панель: «Лифтёр» ВКЛ. Вызовы только регистрируются лампами; кабина едет по приказам, двери закрывает лифтёр кнопкой."
      : "Сервисная панель: «Лифтёр» ВЫКЛ — снова автоматическая работа по вызовам.");
  }
  setSpecialLoad(on) {
    if (this.specialLoadMode === on) return;
    this.specialLoadMode = on;
    if (on) {
      this.hallCalls.clear();
      if (this.doorState === "open") this.doorTimerS = Math.max(this.doorTimerS, this.effectiveDoorDwellS());
      this.log("Сервисная панель: «Специальная загрузка» ВКЛ. Вызовы с этажей сброшены и не принимаются; двери на остановках стоят дольше.");
    } else this.log("Сервисная панель: «Специальная загрузка» ВЫКЛ.");
  }
  setDoorHold(on) {
    if (this.doorHoldMode === on) return;
    this.doorHoldMode = on;
    this.log(on
      ? "Сервисная панель: «Удержание дверей» ВКЛ — открытые двери сами не закроются."
      : "Сервисная панель: «Удержание дверей» ВЫКЛ.");
  }
  setFan(on) {
    if (this.fanOn === on) return;
    this.fanOn = on;
    this.log(on ? "Сервисная панель: вентилятор кабины включён." : "Сервисная панель: вентилятор выключен.");
  }
  setSpare(on) {
    if (this.spareSwitchOn === on) return;
    this.spareSwitchOn = on;
    this.log(`Сервисная панель: «Запасной» переключён в ${on ? "ВКЛ" : "ВЫКЛ"}… и ничего не произошло. Он и правда запасной.`);
  }

  // ---------- Режимы станции и ручная эвакуация (v0.5) ----------
  setFireMode(on) {
    if (this.fireMode === on) return;
    this.fireMode = on;
    if (on) {
      this.fireTrips++;
      this.hallCalls.clear();
      this.carCalls.clear();
      this.levelingFloor = null;
      this.levelingRemainingS = 0;
      const mainFloor = this.cfg.mainLandingFloor ?? this.minFloor;
      this.targetFloor = mainFloor;
      this.targetIsRescue = false;
      this.targetUseTopLeveling = false;
      if (this.doorState === "open" || this.doorState === "opening") {
        if (!this.atFloorExact(mainFloor)) this.doorCloseCommand();
      }
      this.log(`🔥 ПОЖАРНЫЙ РЕЖИМ (ПОЖ): все вызовы сброшены, кабина срочно возвращается на ${mainFloor}-й этаж!`, "alarm");
    } else {
      this.log("Пожарный режим снят. Станция возвращена в нормальную работу.");
    }
  }
  setIndependentMode(on) {
    if (this.independentMode === on) return;
    this.independentMode = on;
    if (on) {
      this.hallCalls.clear();
      this.log("Режим «НЕЗ» (независимый): этажные вызовы отключены, кабина работает только по приказам.");
    } else {
      this.log("Независимый режим «НЕЗ» выключен.");
    }
  }
  setManualBrakeRelease(on) {
    if (this.manualBrakeRelease === on) return;
    this.manualBrakeRelease = on;
    if (on) {
      this.manualEvacuations++;
      this.log("🔧 Ручное растормаживание в шкафу LCM3: тормоз отпущен! Кабина пойдёт в сторону перевеса.", "warn");
    } else {
      this.log("Тормоз наложен обратно.");
    }
  }
  counterweightMassKg() {
    const car = this.cfg.carMassKg ?? 1150;
    const rated = this.cfg.ratedLoadKg ?? 1000;
    const ratio = this.cfg.counterweightBalanceRatio ?? 0.45;
    return car + rated * ratio;
  }
  _tickManualBrakeRelease(dt) {
    if (this.ropeBroken || this.catchersEngaged || this.crashed) {
      this.carVelMps = 0;
      return;
    }
    const carTotal = (this.cfg.carMassKg ?? 1150) + this.loadKg;
    const cw = this.counterweightMassKg();
    // Положительная разница: кабина тяжелее -> едет вниз (-). Противовес тяжелее -> вверх (+).
    const diffKg = cw - carTotal;
    const maxV = 0.28; // медленная эвакуационная скорость от перевеса
    const targetV = Math.abs(diffKg) < 25 ? 0 : clamp((diffKg / 500) * maxV, -maxV, maxV);
    this.carVelMps = approach(this.carVelMps, targetV, 0.35 * dt);
    const lowLimit = this.cfg.bufferFloorM ?? -0.30;
    const highLimit = this.topPosM + 0.30;
    this.carPosM = clamp(this.carPosM + this.carVelMps * dt, lowLimit, highLimit);
    if (this.carPosM <= lowLimit || this.carPosM >= highLimit) this.carVelMps = 0;
  }
  _tickFire(dt) {
    const mainFloor = this.cfg.mainLandingFloor ?? this.minFloor;
    if (!this.powerOn || !this.safetyOk || this.ropeBroken || this.catchersEngaged || this.crashed) {
      this._brake(dt, this.cfg.emergencyDecelMps2);
      return;
    }
    if (this.atFloorExact(mainFloor) && this.stopped) {
      this.targetFloor = null;
      if (this.doorState === "closed" || this.doorState === "closing") this.doorOpenCommand();
      return;
    }
    if (!this.doorsFullyClosed) {
      if (this.doorState === "open" || this.doorState === "opening") this.doorCloseCommand();
      return;
    }
    this.targetFloor = mainFloor;
    this.targetIsRescue = false;
    this.targetUseTopLeveling = false;
    this._moveTowardTarget(dt);
  }

  // ---------- Главный шаг ----------
  tick(dt) {
    if (dt <= 0) return;
    this.time += dt;
    const prevPos = this.carPosM;
    const prevVel = this.carVelMps;
    const wasMoving = !this.stopped;

    this._tickManualDoor(dt);
    this._tickCarDoor(dt);

    if (this.ropeBroken) {
      this._tickRopeBreak(dt); // канат оборван: гравитация, ОС, ловители, буфер
    } else {
      const mode = this.effectiveMode();
      if (mode === "inspection") this._tickInspection(dt);
      else if (mode === "fire") this._tickFire(dt);
      else if (mode === "normal") this._tickNormal(dt);
      else if (mode === "off" && this.manualBrakeRelease) this._tickManualBrakeRelease(dt);
      else this._brake(dt, this.cfg.emergencyDecelMps2); // без питания — только тормоз
    }

    this.carAccelMps2 = dt > 0 ? (this.carVelMps - prevVel) / dt : 0;
    if (!this.powerOn || this.stopped) {
      this.motorCurrentA = 0;
    } else {
      const ratedA = this.cfg.ratedMotorCurrentA ?? 18;
      const imbalance = Math.abs(((this.cfg.carMassKg ?? 1150) + this.loadKg) - this.counterweightMassKg()) / (this.cfg.ratedLoadKg ?? 1000);
      const accelFactor = Math.abs(this.carAccelMps2) / (this.cfg.accelerationMps2 || 0.7);
      this.motorCurrentA = clamp(ratedA * (0.35 + 0.45 * imbalance + 0.35 * accelFactor), 1.5, ratedA * 1.6);
    }

    // Фирменный характер: стук при подъёме именно с 1-го этажа
    if (wasMoving === false && this.atFloorExact(this.minFloor)) this._knock1Armed = true;
    if (this._knock1Armed && this.cfg.knockDepartingFirstFloor && this.carVelMps > 0.05 && this.carPosM >= 0.35) {
      this.log("ТУК! Характерный стук при подъёме с 1-го этажа — он у этого лифта всегда такой.", "knock1");
      this._knock1Armed = false;
    }
    if (this.stopped && !this.atFloorExact(this.minFloor)) this._knock1Armed = false;

    this.distanceM += Math.abs(this.carPosM - prevPos);
    if (!wasMoving && !this.stopped) this.starts++;
  }

  _tickNormal(dt) {
    if (!this.canRunNormal()) {
      if (!this.stopped && (this.targetFloor !== null || this.levelingFloor !== null)) this._tripEmergency(this.safetyReasons()[0] ?? "цепь безопасности разомкнута");
      this._brake(dt, this.cfg.emergencyDecelMps2);
      return;
    }
    if (this.levelingFloor !== null) { this._tickLeveling(dt); return; }
    if (this.targetFloor === null && this.stopped) this._chooseNextTarget();
    if (this.targetFloor !== null) this._moveTowardTarget(dt);
    else this._brake(dt, this.effectiveAcceleration());
  }

  _chooseNextTarget() {
    if (!this.doorsFullyClosed) return;
    const nearest = this.nearestFloor();
    // Встали между этажами (после аварии/ревизии) -> доводка до ближайшего
    if (!this.atFloorExact(nearest)) {
      this.targetFloor = nearest;
      this.targetIsRescue = true;
      this.targetUseTopLeveling = false;
      this.log(`Доводка: станция везёт кабину на ближайший этаж ${nearest} на малой скорости.`);
      return;
    }
    const req = this.dispatchableFloors();
    if (req.length === 0) return;
    if (req.includes(nearest)) { this.clearFloorRequests(nearest); this.doorOpenCommand(); return; }
    const ahead = req.filter(f => Math.sign(this.floorPosM(f) - this.carPosM) === this.lastDirection);
    const pool = ahead.length ? ahead : req;
    pool.sort((a, b) => Math.abs(this.floorPosM(a) - this.carPosM) - Math.abs(this.floorPosM(b) - this.carPosM));
    this.targetFloor = pool[0];
    this.targetIsRescue = false;
    // Решение о долгом выравнивании принимаем ЗДЕСЬ, один раз на всю поездку.
    // Если пересчитывать его на ходу, условие по расстоянию само выключится у цели.
    this.targetUseTopLeveling = this.targetFloor === this.maxFloor &&
      (this.cfg.topFloorLevelingS ?? 0) > 0 &&
      this.floorPosM(this.targetFloor) - this.carPosM > (this.cfg.topFloorLevelingOffsetM ?? 0) + 0.05;
    this.lastDirection = this.floorPosM(this.targetFloor) > this.carPosM ? 1 : -1;
  }

  _moveTowardTarget(dt) {
    const finalPos = this.floorPosM(this.targetFloor);
    // На верхнем этаже этот лифт сначала встаёт ниже уровня и потом долго выравнивается
    const levelingOffset = this.cfg.topFloorLevelingOffsetM ?? 0;
    const useTopLeveling = this.targetUseTopLeveling && this.targetFloor === this.maxFloor && !this.targetIsRescue;
    const targetPos = useTopLeveling ? finalPos - levelingOffset : finalPos;
    const dist = targetPos - this.carPosM;
    const vmax = this.targetIsRescue ? this.cfg.rescueSpeedMps : this.cfg.ratedSpeedMps;
    const a = this.effectiveAcceleration();
    let allowed = Math.min(vmax, Math.sqrt(2 * a * Math.abs(dist)));
    if (Math.abs(dist) > 0.004) allowed = Math.max(allowed, 0.07);
    const desired = Math.sign(dist) * allowed;
    this.carVelMps = approach(this.carVelMps, desired, a * dt);
    if (this.carVelMps !== 0) this.lastDirection = Math.sign(this.carVelMps);
    const newPos = this.carPosM + this.carVelMps * dt;
    const crossed = Math.sign(targetPos - newPos) !== Math.sign(dist) || newPos === targetPos;
    if ((crossed && Math.abs(dist) < 0.05) || Math.abs(dist) <= 0.002) {
      this.carPosM = targetPos;
      this.carVelMps = 0;
      const arrived = this.targetFloor;
      this.targetFloor = null; this.targetIsRescue = false; this.targetUseTopLeveling = false;
      if (useTopLeveling) this._startTopFloorLeveling(arrived);
      else { this.clearFloorRequests(arrived); this.doorOpenCommand(); }
    } else {
      this.carPosM = newPos;
    }
  }

  _startTopFloorLeveling(floor) {
    this.levelingFloor = floor;
    this.levelingDurationS = this.cfg.topFloorLevelingS;
    this.levelingRemainingS = this.levelingDurationS;
    this.levelingStartPosM = this.carPosM;
    const offMm = Math.round(Math.abs(this.floorPosM(floor) - this.carPosM) * 1000);
    this.log(this.cfg.loudKnockTopFloor
      ? `БАМ! Очень громкий стук на ${floor}-м этаже. Кабина встала на ${offMm} мм ниже и начала своё долгое выравнивание…`
      : `Этаж ${floor}: начато выравнивание с отклонением ${offMm} мм.`, "knock10");
  }

  _tickLeveling(dt) {
    const floor = this.levelingFloor;
    const finalPos = this.floorPosM(floor);
    this.levelingRemainingS = Math.max(0, this.levelingRemainingS - dt);
    const elapsed = this.levelingDurationS - this.levelingRemainingS;
    const p = clamp(elapsed / this.levelingDurationS, 0, 1);
    const eased = p * p * (3 - 2 * p);
    const residual = (this.levelingStartPosM - finalPos) * (1 - eased);
    const hunting = Math.sin(elapsed * 2.1) * 0.004 * (1 - p); // лёгкая «охота» вокруг уровня
    const newPos = finalPos + residual + hunting;
    this.carVelMps = dt > 0 ? (newPos - this.carPosM) / dt : 0;
    this.carPosM = newPos;
    if (this.levelingRemainingS <= 0) {
      this.carPosM = finalPos;
      this.carVelMps = 0;
      this.levelingFloor = null;
      this.lastLevelingS = this.levelingDurationS;
      this.log(`Выравнивание на ${floor}-м завершено: заняло ${this.levelingDurationS.toFixed(0)} с, теперь точно ±0 мм.`);
      this.clearFloorRequests(floor);
      this.doorOpenCommand();
    }
  }

  _inspectionDir() {
    if (this.roofInspection) {
      if (this.roofUpHeld && !this.roofDownHeld) return 1;
      if (this.roofDownHeld && !this.roofUpHeld) return -1;
    }
    if (this.cabinetService) {
      if (this.cabinetUpHeld && !this.cabinetDownHeld) return 1;
      if (this.cabinetDownHeld && !this.cabinetUpHeld) return -1;
    }
    return 0;
  }

  _tickInspection(dt) {
    if (!this.canRunInspection()) { this._brake(dt, this.cfg.emergencyDecelMps2); return; }
    const dir = this._inspectionDir();
    // Концевые отключены лабораторией — кабина дойдёт до буфера/перекрытия
    const lowLimit = this.limitsDisabled ? (this.cfg.pitFloorM ?? -0.35) : -0.12;
    const highLimit = this.limitsDisabled ? this.topPosM + 0.35 : this.topPosM + 0.12;
    let desired = dir * this.cfg.inspectionSpeedMps;
    if (dir < 0 && this.carPosM <= lowLimit) {
      desired = 0; this.carPosM = lowLimit;
      if (!this._lowLimitLogged) { this.log("Нижний концевой выключатель. Дальше вниз — буфер.", "warn"); this._lowLimitLogged = true; }
    } else if (dir < 0) this._highLimitLogged = false;
    if (dir > 0 && this.carPosM >= highLimit) {
      desired = 0; this.carPosM = highLimit;
      if (!this._highLimitLogged) { this.log("Верхний концевой выключатель. Выше только перекрытие шахты.", "warn"); this._highLimitLogged = true; }
    } else if (dir > 0) this._lowLimitLogged = false;
    this.carVelMps = approach(this.carVelMps, desired, 0.6 * dt);
    if (this.carVelMps !== 0) this.lastDirection = Math.sign(this.carVelMps);
    this.carPosM = clamp(this.carPosM + this.carVelMps * dt, lowLimit, highLimit);
  }

  _brake(dt, decel) {
    this.carVelMps = approach(this.carVelMps, 0, decel * dt);
    this.carPosM = clamp(this.carPosM + this.carVelMps * dt, -0.35, this.topPosM + 0.35);
  }

  _tickCarDoor(dt) {
    const powered = this.powerOn || this.doorManualMotion;
    if (this.doorState === "opening" && powered) {
      this.door = clamp(this.door + dt / this.cfg.doorOpenTimeS, 0, 1);
      if (this.door >= 1) {
        this.doorState = "open";
        this.doorTimerS = this.effectiveDoorDwellS();
        if (this._doorCyclePhase === "opening" && this._doorCycleStartS !== null)
          this.lastDoorOpenS = this.time - this._doorCycleStartS;
        this._doorCyclePhase = null;
        const f = this.doorZoneFloor();
        if (f !== null) this.alightPassengers(f); // пассажиры выходят при полном открытии
      }
    } else if (this.doorState === "open") {
      // Перегруз, пожарный возврат, удержание или лифтёр держат двери открытыми
      if (!this.doorManualHold && this.powerOn && !this.doorHoldMode && !this.attendantMode && !this.overload && !this.fireMode) {
        this.doorTimerS -= dt;
        if (this.doorTimerS <= 0) this.doorCloseCommand();
      }
    } else if (this.doorState === "closing" && powered) {
      // Препятствие в проёме: фотоэлемент/кромка дают реверс — двери идут обратно.
      if (this.doorObstruction && this.door <= 0.95) {
        this.doorState = "opening";
        this.doorReversals++;
        this._doorCycleStartS = this.time;
        this._doorCyclePhase = "opening";
        this.log("↩ Реверс дверей: препятствие в проёме, двери идут обратно.", "warn");
      } else {
        this.door = clamp(this.door - dt / this.cfg.doorCloseTimeS, 0, 1);
        if (this.door <= 0) {
          this.doorState = "closed";
          this.doorManualMotion = false;
          if (this._doorCyclePhase === "closing" && this._doorCycleStartS !== null)
            this.lastDoorCloseS = this.time - this._doorCycleStartS;
          this._doorCyclePhase = null;
        }
      }
    }
  }

  _tickManualDoor(dt) {
    if (this.manualLandingFloor === null) return;
    const rate = this.manualLandingTarget === 1 ? dt / 0.9 : dt / 1.1;
    this.manualLandingOpening = approach(this.manualLandingOpening, this.manualLandingTarget, rate);
    if (this.manualLandingTarget === 0 && this.manualLandingOpening <= 0) {
      this.log(`ДШ этажа ${this.manualLandingFloor} закрыта, замок защёлкнут. Цепь безопасности восстановлена.`);
      this.manualLandingFloor = null;
    }
  }
}
