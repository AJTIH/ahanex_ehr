export const paths = {
  home: "/ip/part-bill",
  patient: (number, upTo) => `/ip/part-bill?patient=${encodeURIComponent(number)}${upTo ? `&upTo=${upTo}` : ""}`,
  print: (admissionId, upTo) => `/ip/part-bill/print/${admissionId}${upTo ? `?upTo=${upTo}` : ""}`,
};
