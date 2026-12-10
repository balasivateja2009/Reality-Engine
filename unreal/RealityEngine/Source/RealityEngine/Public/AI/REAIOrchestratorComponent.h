#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "REAIOrchestratorComponent.generated.h"

UCLASS(ClassGroup=(RealityEngine), meta=(BlueprintSpawnableComponent))
class REALITYENGINE_API UREAIOrchestratorComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UFUNCTION(BlueprintCallable) void AskRealityEngine(const FString& NaturalLanguageObjective);
};
