import { describe, expect, it } from "vitest";
import {
  addAttachments,
  inside,
  MAX_ATTACHMENTS,
  pastedImages,
  removeAttachment,
  type Attachment,
} from "./attachments";

const file = (n: number): Attachment => ({ ruta: `C:\\f\\${n}.png`, nombre: `${n}.png`, tipo: "imagen" });

describe("attachments", () => {
  it("adds without repeating a path", () => {
    const { list, error } = addAttachments([file(1)], [file(1), file(2)]);
    expect(list.map((a) => a.nombre)).toEqual(["1.png", "2.png"]);
    expect(error).toBeNull();
  });

  it("stops at eight and says why", () => {
    const seven = Array.from({ length: 7 }, (_, i) => file(i));
    const { list, error } = addAttachments(seven, [file(7), file(8)]);
    expect(list).toHaveLength(MAX_ATTACHMENTS);
    expect(error).toBe("Puedes adjuntar como máximo 8 archivos.");
  });

  it("removes only the one asked", () => {
    expect(removeAttachment([file(1), file(2)], "C:\\f\\1.png")).toEqual([file(2)]);
  });

  it("takes the image of a screenshot, but lets text with its drawing paste as text", () => {
    const png = { type: "image/png" } as File;
    const html = { type: "text/html" } as File;
    expect(pastedImages({ types: ["Files"], files: [png, html] })).toEqual([png]);
    // Celdas de Excel: texto y, además, su dibujo.
    expect(pastedImages({ types: ["text/plain", "Files"], files: [png] })).toEqual([]);
    expect(pastedImages({ types: ["text/plain"], files: [] })).toEqual([]);
  });

  it("knows whether a drop falls on the chat", () => {
    const rect = { left: 10, top: 10, right: 110, bottom: 60 };
    expect(inside(rect, 10, 60)).toBe(true);
    expect(inside(rect, 111, 30)).toBe(false);
  });
});
