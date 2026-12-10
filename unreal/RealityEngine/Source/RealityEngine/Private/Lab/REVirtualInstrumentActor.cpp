#include "Lab/REVirtualInstrumentActor.h"
void AREVirtualInstrumentActor::RecordMeasurement(double Value, const FString& Unit, EREEpistemicStatus Status)
{
    LatestReading.Value = Value; LatestReading.bHasValue = true; LatestReading.Unit = Unit; LatestReading.Epistemic = Status;
}
