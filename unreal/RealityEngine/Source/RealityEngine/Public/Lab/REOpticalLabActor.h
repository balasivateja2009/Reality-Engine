#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "REOpticalLabActor.generated.h"

UCLASS()
class REALITYENGINE_API AREOpticalLabActor : public AActor
{
    GENERATED_BODY()
public:
    AREOpticalLabActor() { PrimaryActorTick.bCanEverTick = true; }
    UFUNCTION(BlueprintCallable) void RunOpticalBenchRayTrace();
    virtual void Tick(float DeltaSeconds) override;
private:
    TArray<TArray<FVector>> TracedRaysCm;
};
