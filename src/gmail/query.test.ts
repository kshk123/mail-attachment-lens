import { describe, expect, it } from "vitest";
import {
  buildGmailLabelQuery,
  buildGmailQuery,
  buildStructuredGmailQuery
} from "./query";

describe("buildStructuredGmailQuery", () => {
  it("returns no constraints for the default filters", () => {
    expect(
      buildStructuredGmailQuery({
        locationQueries: [],
        dateRange: "any",
        startDate: "",
        endDate: "",
        sender: "",
        subject: ""
      })
    ).toBe("");
  });

  it("translates plain filter values into Gmail syntax", () => {
    expect(
      buildStructuredGmailQuery({
        locationQueries: ["in:inbox"],
        dateRange: "30d",
        startDate: "",
        endDate: "",
        sender: "alice@example.com",
        subject: "Quarterly report"
      })
    ).toBe(
      'in:inbox newer_than:30d from:"alice@example.com" subject:"Quarterly report"'
    );
  });

  it("neutralizes query syntax inside plain text fields", () => {
    expect(
      buildStructuredGmailQuery({
        locationQueries: ["in:sent"],
        dateRange: "any",
        startDate: "",
        endDate: "",
        sender: '"alice"\\test@example.com',
        subject: 'Invoice "April"'
      })
    ).toBe(
      'in:sent from:"\\"alice\\"\\\\test@example.com" subject:"Invoice \\"April\\""'
    );
  });

  it("builds an inclusive custom date range", () => {
    expect(
      buildStructuredGmailQuery({
        locationQueries: [],
        dateRange: "custom",
        startDate: "2026-03-01",
        endDate: "2026-03-31",
        sender: "",
        subject: ""
      })
    ).toBe("after:2026/03/01 before:2026/04/01");
  });

  it("searches multiple selected locations with OR semantics", () => {
    expect(
      buildStructuredGmailQuery({
        locationQueries: ["in:inbox", 'label:"Receipts"'],
        dateRange: "any",
        startDate: "",
        endDate: "",
        sender: "",
        subject: ""
      })
    ).toBe('{in:inbox label:"Receipts"}');
  });
});

describe("buildGmailLabelQuery", () => {
  it("quotes user label names and removes Gmail query syntax", () => {
    expect(buildGmailLabelQuery('Invoices "Paid"')).toBe(
      'label:"Invoices \\"Paid\\""'
    );
  });
});

describe("buildGmailQuery", () => {
  it("searches all messages with attachments when the query is empty", () => {
    expect(buildGmailQuery("")).toBe("has:attachment");
  });

  it("adds the attachment constraint to a user query", () => {
    expect(buildGmailQuery("from:alice@example.com after:2025/01/01")).toBe(
      "(from:alice@example.com after:2025/01/01) has:attachment"
    );
  });

  it("does not duplicate an existing attachment constraint", () => {
    expect(buildGmailQuery("from:alice has:attachment")).toBe(
      "from:alice has:attachment"
    );
  });
});
