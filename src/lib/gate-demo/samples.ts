/** Sample plate photos (Wikimedia Commons; credits in public/demo/plates/README.md). */
export const SAMPLE_PLATES: { src: string; label: string }[] = [
  { src: '/demo/plates/ap5be3663-car.jpg', label: 'AP 5BE 3663 · Chevrolet, rear' },
  { src: '/demo/plates/kl7bj5559-car.jpg', label: 'KL 7BJ 5559 · VW Beetle, front' },
  { src: '/demo/plates/ahs7441-jeep.jpg', label: 'AHS 7441 · Mahindra jeep' },
  { src: '/demo/plates/kl6d827-car.jpg', label: 'KL 6D 827 · car, front' },
  { src: '/demo/plates/ka19p8488-plate.jpg', label: 'KA 19P 8488 · plate close-up' },
  { src: '/demo/plates/kl47f7878-plate.jpg', label: 'KL 47F 7878 · plate close-up' },
]

export const VEHICLE_TYPES = [
  { value: 'CAR', label: 'Car' },
  { value: 'SUV', label: 'SUV' },
  { value: 'MOTORCYCLE', label: 'Motorcycle' },
  { value: 'BUS', label: 'Bus' },
  { value: 'TRUCK', label: 'Truck' },
  { value: 'VAN', label: 'Van' },
  { value: 'BICYCLE', label: 'Bicycle' },
] as const
