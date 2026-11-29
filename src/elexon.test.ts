import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { elexonBmUnitId, gspGroupId, nationalGridBmUnitId, settlementDate } from "./domain.ts";
import {
  idsMissingFromBody,
  isFortyEightPeriodDay,
  proxiesFromBodies,
  proxyFingerprint,
  selectProxyUnits,
  settlementDatesInclusive,
} from "./elexon.ts";

const day = settlementDate("2026-11-18");

function unit(id: string, ng: string, gsp: string) {
  return {
    elexonId: elexonBmUnitId(id),
    nationalGridId: nationalGridBmUnitId(ng),
    gspGroupId: gspGroupId(gsp),
    fuelType: null,
    name: id,
  };
}

describe("selectProxyUnits", () => {
  it("keeps a Scottish MDO or MDB unit with an soFlag acceptance", () => {
    const proxies = selectProxyUnits({
      units: [
        unit("E_ARBRB-1", "ARBRB-1", "_P"),
        unit("E_BROXB-1", "BROXB-1", "_N"),
        unit("2__PFLEX002", "AG-PFLX02", "_P"),
        unit("T_OFF-1", "OFF-1", "_A"),
      ],
      submissions: [
        { unit: elexonBmUnitId("E_ARBRB-1"), kind: "MDO", day },
        { unit: elexonBmUnitId("E_ARBRB-1"), kind: "MDB", day },
        { unit: elexonBmUnitId("E_BROXB-1"), kind: "MDO", day },
        { unit: elexonBmUnitId("2__PFLEX002"), kind: "MDB", day },
        { unit: elexonBmUnitId("T_OFF-1"), kind: "MDO", day },
      ],
      soFlaggedUnits: [elexonBmUnitId("E_ARBRB-1"), elexonBmUnitId("T_OFF-1")],
    });
    assert.deepEqual(
      proxies.map((proxy) => `${proxy.kind} ${proxy.unit.elexonId} ${proxy.gspGroupId} ${proxy.submitted}`),
      ["constraintUnitProxy E_ARBRB-1 _P both"],
    );
  });

  it("reads the same proxy from reference, MDO, MDB, and BOALF bodies", () => {
    const reference = [
      {
        elexonBmUnit: "E_ARBRB-1",
        nationalGridBmUnit: "ARBRB-1",
        gspGroupId: "_P",
        fuelType: "OTHER",
        bmUnitName: "Arbroath",
      },
      {
        elexonBmUnit: "E_BROXB-1",
        nationalGridBmUnit: "BROXB-1",
        gspGroupId: "_N",
        fuelType: null,
        bmUnitName: "Broxburn",
      },
    ];
    const proxies = proxiesFromBodies({
      day,
      reference,
      mdo: [
        {
          data: [
            { dataset: "MDO", settlementDate: "2026-11-18", bmUnit: "E_ARBRB-1", nationalGridBmUnit: "ARBRB-1" },
            { dataset: "MDO", settlementDate: "2026-11-18", bmUnit: "E_BROXB-1", nationalGridBmUnit: "BROXB-1" },
            { dataset: "MDO", settlementDate: "2026-11-17", bmUnit: "E_BROXB-1", nationalGridBmUnit: "BROXB-1" },
          ],
        },
      ],
      mdb: [
        {
          data: [{ dataset: "MDB", settlementDate: "2026-11-18", nationalGridBmUnit: "ARBRB-1" }],
        },
      ],
      boalf: {
        data: [
          { dataset: "BOALF", settlementDate: "2026-11-18", bmUnit: "E_ARBRB-1", soFlag: false },
          { dataset: "BOALF", settlementDate: "2026-11-18", bmUnit: "E_ARBRB-1", soFlag: true },
          { dataset: "BOALF", settlementDate: "2026-11-18", bmUnit: "E_BROXB-1", soFlag: false },
        ],
      },
    });
    assert.equal(proxyFingerprint(proxies), "constraintUnitProxy E_ARBRB-1 _P both");
  });
});

describe("month", () => {
  it("lists 1 November 2026 through 25 November 2026", () => {
    const dates = settlementDatesInclusive(settlementDate("2026-11-01"), settlementDate("2026-11-25"));
    assert.equal(dates.length, 25);
    assert.equal(dates[0], "2026-11-01");
    assert.equal(dates[24], "2026-11-25");
    assert.equal(isFortyEightPeriodDay(settlementDate("2026-11-18")), true);
    assert.equal(isFortyEightPeriodDay(settlementDate("2026-03-28")), false);
    assert.equal(isFortyEightPeriodDay(settlementDate("2026-10-24")), false);
  });
});

describe("response body", () => {
  it("rejects a printed id that the body does not contain", () => {
    const body = '{"bmUnit":"E_ARBRB-1"}';
    assert.deepEqual(idsMissingFromBody(["E_ARBRB-1"], body), []);
    assert.deepEqual(idsMissingFromBody(["V__PHABI010"], body), ["V__PHABI010"]);
  });
});

describe("2026-11-18 fixtures", () => {
  it("returns the three spike proxy units", () => {
    const dir = fileURLToPath(new URL("../fixtures/proxy/2026-11-18/", import.meta.url));
    const referenceText = readFileSync(`${dir}reference.json`, "utf8");
    const mdoText = readFileSync(`${dir}mdo.json`, "utf8");
    const mdbText = readFileSync(`${dir}mdb.json`, "utf8");
    const boalfText = readFileSync(`${dir}boalf.json`, "utf8");
    const body = `${referenceText}\n${mdoText}\n${mdbText}\n${boalfText}`;
    const proxies = proxiesFromBodies({
      day,
      reference: JSON.parse(referenceText),
      mdo: [JSON.parse(mdoText)],
      mdb: [JSON.parse(mdbText)],
      boalf: JSON.parse(boalfText),
    });
    assert.deepEqual(
      proxies.map((proxy) => proxy.unit.elexonId),
      ["2__PFLEX002", "E_ARBRB-1", "V__PHABI010"],
    );
    for (const proxy of proxies) {
      assert.equal(proxy.kind, "constraintUnitProxy");
      assert.equal(proxy.submitted, "both");
      assert.equal(proxy.gspGroupId, "_P");
    }
    assert.deepEqual(
      idsMissingFromBody(
        proxies.map((proxy) => proxy.unit.elexonId),
        body,
      ),
      [],
    );
  });
});
