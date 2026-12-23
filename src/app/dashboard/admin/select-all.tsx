"use client";

export function SelectAll({ label }: { label: string }) {
  return <button type="button" className="button-secondary" onClick={event => {
    const boxes = [...event.currentTarget.form!.querySelectorAll<HTMLInputElement>("input[name=volunteerId]:enabled")];
    const select = boxes.some(box => !box.checked);
    for (const box of boxes) box.checked = select;
  }}>{label}</button>;
}
