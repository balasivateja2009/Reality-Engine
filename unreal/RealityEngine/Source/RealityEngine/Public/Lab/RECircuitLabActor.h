#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "RECircuitLabActor.generated.h"

UCLASS()
class REALITYENGINE_API ARECircuitLabActor : public AActor
{
    GENERATED_BODY()
public:
    ARECircuitLabActor() { PrimaryActorTick.bCanEverTick = false; }
    UFUNCTION(BlueprintCallable) void SolveNetlistDC(const FString& ComponentsJson);
    UFUNCTION(BlueprintCallable) void SolveNetlistTransient(const FString& ComponentsJson, float DurationSeconds = 0.005f, float StepSeconds = 0.0001f);
    UPROPERTY(BlueprintReadOnly) FString LastSolverOutputJson;
};
