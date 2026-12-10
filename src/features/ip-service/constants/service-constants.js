export const paths = {
  home: "/ip/services",
  patient: (number) => `/ip/services?patient=${encodeURIComponent(number)}`,
  slip: (batchId) => `/ip/services/slip/${batchId}`,
};
