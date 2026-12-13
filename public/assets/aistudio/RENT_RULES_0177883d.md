# Cold-storage rent rules

Rent mode is configured on each storage assignment and supports both daily and monthly charging.

- **Daily:** rate per patti is multiplied by each occupied calendar day. Rent generation writes one dated entry per day.
- **Monthly:** rate per patti is treated as a calendar-month rate. Partial months are prorated using actual days in that calendar month. For example, 16 occupied days in a 31-day month at Rs. 3,000/month is Rs. 1,548.39.
- Assignment start and end dates are inclusive.
- The patti cannot have overlapping assignments for the same business.
- A rent entry is not generated twice for the same assignment and exact period.
- Rent generation and rent collection are separate events. A payment does not erase the rent charge.
- Rate changes should be handled by closing the existing assignment and creating a new assignment with the new rate and effective date. This preserves the historical rate.
