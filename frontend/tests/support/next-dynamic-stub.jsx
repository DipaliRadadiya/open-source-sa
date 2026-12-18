export default function dynamic() {
  return function Editor({ filename, value, onChange, readOnly }) {
    return <textarea aria-label={filename} value={value} readOnly={readOnly} onChange={(event) => onChange?.(event.target.value)} />;
  };
}
