#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Core/REWorldTypes.h"
#include "REVirtualInstrumentActor.generated.h"

UCLASS()
class REALITYENGINE_API AREVirtualInstrumentActor : public AActor
{
    GENERATED_BODY()
public:
    UPROPERTY(EditAnywhere, BlueprintReadWrite) FString InstrumentType = TEXT("Multimeter");
    UPROPERTY(BlueprintReadOnly) FREQuantity LatestReading;
    UFUNCTION(BlueprintCallable) void RecordMeasurement(double Value, const FString& Unit, EREEpistemicStatus Status = EREEpistemicStatus::Simulated);
};
